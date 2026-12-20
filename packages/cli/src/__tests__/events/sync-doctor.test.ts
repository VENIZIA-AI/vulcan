import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VulcanConfigSchema } from '../../config/index.ts';
import { ProjectManifest } from '../../manifest/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const SRC = join(import.meta.dir, '..', '..');

const HOOK_EVENTS = [
  'SessionStart',
  'SubagentStart',
  'SubagentStop',
  'PostToolUse',
  'Stop',
  'UserPromptSubmit',
];

const HOOK = 'node_modules/@venizia/vulcan/base/hooks/event.ts';

const STOP_HOOK = 'node_modules/@venizia/vulcan/base/hooks/board-stop.ts';

const CONTEXT_HOOK = 'node_modules/@venizia/vulcan/base/hooks/board-context.ts';

const parse = (events: unknown) => {
  return VulcanConfigSchema.safeParse({ events });
};

const config = (opts: { events?: string; hooks?: string }) => {
  return `export default {${opts.events === undefined ? '' : ` board: { events: ${opts.events} },`}${opts.hooks === undefined ? '' : ` agent: { claude: { settings: { hooks: ${opts.hooks} } } },`} };\n`;
};

const projectWith = (opts: { events?: string; hooks?: string }): string => {
  return createProject({
    files: { '.configs/vulcan.config.mts': config(opts), 'AGENTS.md': '# x\n' },
  });
};

const sync = (opts: { root: string }) => {
  return runCli({
    args: ['project', 'sync', '--agents', 'claude'],
    cwd: opts.root,
    env: hermeticEnv(),
  });
};

const settingsOf = (opts: {
  root: string;
}): {
  hooks?: Record<string, { matcher?: string; hooks: { command: string; timeout?: number }[] }[]>;
} => {
  return JSON.parse(readFileSync(join(opts.root, '.claude/settings.json'), 'utf8'));
};

const eventEntries = (opts: { root: string }) => {
  return Object.entries(settingsOf(opts).hooks ?? {}).flatMap(([name, entries]) => {
    return entries
      .filter((entry) => {
        return entry.hooks.some((hook) => {
          return (
            hook.command.includes(HOOK) ||
            hook.command.includes(STOP_HOOK) ||
            hook.command.includes(CONTEXT_HOOK)
          );
        });
      })
      .map((entry) => {
        return { name, entry };
      });
  });
};

describe('events in the config', () => {
  test('off by default, with no folder', () => {
    expect(VulcanConfigSchema.parse({}).events).toEqual({
      hooks: { use: false },
      postCommit: { use: false },
      transports: [],
    });
  });

  test('log is refused with where it went and the codemod that moves it', () => {
    const result = parse({ log: true });

    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain('hooks: { use: <the same value> }');
    expect(JSON.stringify(result.error?.issues)).toContain('events-use');
  });

  test('hooks are accepted', () => {
    expect(parse({ hooks: { use: true } }).success).toBe(true);
    expect(parse({}).success).toBe(true);
  });

  test('dir is gone, whatever its value: refused with the reason and nothing moved', () => {
    for (const dir of ['/shared', '/home/me/work/.agents/local/events', 'events', '~/events', '']) {
      const result = parse({ dir });

      expect(result.success, dir).toBe(false);
      expect(JSON.stringify(result.error?.issues), dir).toContain('gone');
    }
  });

  test('a wrong type and an unknown key are refused', () => {
    expect(parse({ hooks: { use: 'yes' } }).success).toBe(false);
    expect(parse({ hooks: true }).success).toBe(false);
    expect(parse({ logging: true }).success).toBe(false);
    expect(VulcanConfigSchema.safeParse({ eventLog: true }).success).toBe(false);
  });
});

describe('the manifest', () => {
  const manifestOf = (events: unknown) => {
    return JSON.parse(
      ProjectManifest.render({
        root: createProject({ files: {} }),
        config: VulcanConfigSchema.parse({ events }),
      }),
    );
  };

  test('carries events only when the log is on', () => {
    expect(manifestOf(undefined).events).toBeUndefined();
    expect(manifestOf({ hooks: { use: false } }).events).toBeUndefined();
    expect(manifestOf({ hooks: { use: true } }).events).toEqual({ log: true });
  });
});

describe('vulcan project sync and the event hooks', () => {
  test('hooks: { use: true } installs one entry per event, SendMessage, Bash and the edit tools only on PostToolUse, fast and fail-open', () => {
    const root = projectWith({ events: '{ hooks: { use: true } }' });
    const result = sync({ root });

    expect(result.code, result.stderr).toBe(0);

    const found = eventEntries({ root });

    expect(
      found
        .map((item) => {
          return item.name;
        })
        .sort(),
    ).toEqual([...HOOK_EVENTS].sort());
    expect(
      found.find((item) => {
        return item.name === 'PostToolUse';
      })?.entry.matcher,
    ).toBe('SendMessage|Bash|Write|Edit|MultiEdit|NotebookEdit');

    for (const { entry, name } of found) {
      for (const hook of entry.hooks) {
        expect(hook.timeout).toBe(name === 'Stop' ? 10 : 5);
        expect(hook.command).toEndWith('exit 0');
      }
    }

    const startCommands = found
      .filter((item) => {
        return item.name === 'SessionStart';
      })
      .flatMap((item) => {
        return item.entry.hooks.map((hook) => {
          return hook.command;
        });
      });

    expect(
      startCommands.some((command) => {
        return command.includes(HOOK);
      }),
    ).toBe(true);
    expect(
      startCommands.some((command) => {
        return command.includes(CONTEXT_HOOK);
      }),
    ).toBe(true);

    expect(sync({ root }).code).toBe(0);
    expect(eventEntries({ root })).toHaveLength(HOOK_EVENTS.length);
  });

  test('an old install, whose PostToolUse entry has no matcher and which has a Stop entry that ran the event script, is replaced by the new one: a matcher for SendMessage, Bash and the edit tools, no Notification entry, and the board Stop hook', () => {
    const root = projectWith({ events: '{ hooks: { use: true } }' });

    sync({ root });

    // What the sync of the release before wrote: the entries in the settings and in the record of what it put there.
    for (const name of ['settings.json', 'vulcan-managed.json']) {
      const file = join(root, '.claude', name);
      const settings = JSON.parse(readFileSync(file, 'utf8'));
      const [entry] = settings.hooks.PostToolUse.filter(
        (item: { hooks: { command: string }[] }) => {
          return item.hooks.some((hook) => {
            return hook.command.includes(HOOK);
          });
        },
      );

      delete entry.matcher;
      settings.hooks.Notification = [
        { hooks: [{ type: 'command', command: entry.hooks[0].command, timeout: 5 }] },
      ];
      settings.hooks.Stop = [
        { hooks: [{ type: 'command', command: entry.hooks[0].command, timeout: 5 }] },
      ];
      writeFileSync(file, JSON.stringify(settings, null, 2));
    }

    expect(
      eventEntries({ root }).find((item) => {
        return item.name === 'Stop';
      }),
    ).toBeDefined();
    expect(
      eventEntries({ root }).find((item) => {
        return item.name === 'Notification';
      }),
    ).toBeDefined();
    expect(sync({ root }).code).toBe(0);

    const after = eventEntries({ root });

    expect(
      after.filter((item) => {
        return item.name === 'PostToolUse';
      }),
    ).toHaveLength(1);
    expect(
      after.filter((item) => {
        return item.name === 'Notification';
      }),
    ).toHaveLength(0);
    expect(
      after.find((item) => {
        return item.name === 'PostToolUse';
      })?.entry.matcher,
    ).toBe('SendMessage|Bash|Write|Edit|MultiEdit|NotebookEdit');
    // The old Stop entry ran the event script; the one now installed is the board's own, and there is only one.
    const stops = after.filter((item) => {
      return item.name === 'Stop';
    });

    expect(stops).toHaveLength(1);
    expect(stops[0]?.entry.hooks[0]?.command).toContain('hooks/board-stop.ts');
  });

  test('log off installs none', () => {
    expect(
      eventEntries({
        root: (() => {
          const root = projectWith({});
          sync({ root });

          return root;
        })(),
      }),
    ).toHaveLength(0);
  });

  test('turning the log off takes exactly our entries back and keeps the project own hooks', () => {
    const own = "{ Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] }";
    const root = projectWith({ events: '{ hooks: { use: true } }', hooks: own });

    sync({ root });

    expect(eventEntries({ root })).toHaveLength(HOOK_EVENTS.length);

    writeFileSync(join(root, '.configs/vulcan.config.mts'), config({ hooks: own }));
    sync({ root });

    const after = settingsOf({ root });

    expect(eventEntries({ root })).toHaveLength(0);
    expect(JSON.stringify(after.hooks?.Stop)).toContain('echo mine');
    expect(after.hooks?.SessionStart?.length).toBeGreaterThan(0);
  });
});

describe('the hook stays light', () => {
  const transpiler = new Bun.Transpiler({ loader: 'ts' });

  const reached = (opts: { entry: string; isStaticOnly?: boolean }) => {
    const files = new Set<string>();
    const packages = new Set<string>();
    const queue = [opts.entry];

    while (queue.length > 0) {
      const file = queue.pop() ?? '';

      if (files.has(file)) {
        continue;
      }

      files.add(file);

      const scannedImports = transpiler.scanImports(readFileSync(file, 'utf8'));

      for (const found of scannedImports) {
        if (opts.isStaticOnly === true && found.kind === 'dynamic-import') {
          continue;
        }

        if (found.path.startsWith('.')) {
          queue.push(join(dirname(file), found.path));
        } else {
          packages.add(found.path);
        }
      }
    }

    return { files, packages };
  };

  test('the events module reaches no config, no zod, no atlas and no other vulcan module but record.ts, types.ts, the fallback and json.ts', () => {
    const { files, packages } = reached({ entry: join(SRC, 'events', 'hook.ts') });
    const outside = [...files]
      .map((file) => {
        return file.slice(SRC.length + 1);
      })
      .filter((file) => {
        return !file.startsWith('events/');
      });

    // bun:sqlite is the store's one runtime module, and node:module is for the logger's lazy require of winston. common/types.ts holds ConstClass, which EventTypes extends, Fallback answers a read that throws and
    // JSONValue.parse answers a JSON text that does not parse: none imports anything, so the hook still loads no package.
    // The cursors of the active transports are made on this path, from plain JSON: the resolver, the profile schemas and the config
    // (all zod) must stay out of it, and this exact list says so.
    expect(outside.sort()).toEqual([
      'common/fallback.ts',
      'common/json.ts',
      'common/record.ts',
      'common/types.ts',
      'transports/active.ts',
      'transports/constants.ts',
      'transports/cursors.ts',
      'transports/fingerprint.ts',
      'transports/hosts.ts',
      'transports/lock.ts',
      'transports/server-key.ts',
      'transports/spawner.ts',
    ]);
    expect([...packages].sort()).toEqual([
      'bun:sqlite',
      'node:child_process',
      'node:crypto',
      'node:fs',
      'node:module',
      'node:os',
      'node:path',
    ]);
  });

  test('the event command reaches atlas through no static import', () => {
    // `event ship` of an http entry loads the config with a dynamic import, which only that run pays for.
    const { packages } = reached({
      entry: join(SRC, 'commands', 'event.command.ts'),
      isStaticOnly: true,
    });

    expect(packages.has('@venizia/vulcan-atlas')).toBe(false);
    expect(packages.has('zod')).toBe(false);
  });

  test('the allocator of flow numbers is loaded by a dynamic import only', () => {
    const sourcePaths = [
      join(SRC, 'commands', 'event.command.ts'),
      join(SRC, 'events', 'hook.ts'),
      join(SRC, 'events', 'flow-placement.ts'),
    ];

    for (const entry of sourcePaths) {
      const { files } = reached({ entry, isStaticOnly: true });
      const loaded = [...files].map((file) => {
        return file.slice(SRC.length + 1);
      });

      expect(loaded).not.toContain('transports/allocator.ts');
      expect(loaded).not.toContain('transports/senders.ts');
    }
  });
});
