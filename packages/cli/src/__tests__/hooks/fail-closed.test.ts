import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { GuardWrapper } from '../../agents/guard-wrapper.ts';
import oldGuards from '../fixtures/claude-guards-0.5.0-18.json';
import { fileToolEvent, toolEvent } from '../helpers/hook-event.helper.ts';
import { REPAIRS } from '../helpers/repair-lines.helper.ts';

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const SHIPPED_SETTINGS = join(PACKAGE_ROOT, 'base', 'claude', 'settings.json');

// Every test here starts bun processes (a hook, twice in some): its time is the machine's load, not a property
// of the hooks. The default of 5 s was reached on a loaded run of the whole suite, so this file allows 60 s. A hook
// that hangs still fails: `SpawnUtility.spawnSyncBounded` kills a spawn after 120 s and throws, a sync spawn being the one wait
// the test timeout cannot cut short.
setDefaultTimeout(60_000);

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'vulcan-fail-closed-'));

  roots.push(root);

  return root;
};

interface IShippedHook {
  event: string;
  command: string;
}

/** Every hook command of a settings file, as Claude Code would run it. */
const hooksOf = (path: string): IShippedHook[] => {
  const settings: {
    hooks: Record<string, { hooks: { command: string }[] }[]>;
  } = JSON.parse(readFileSync(path, 'utf8'));

  return Object.entries(settings.hooks).flatMap(([event, entries]) => {
    return entries.flatMap((entry) => {
      return entry.hooks.map((hook) => {
        return { event, command: hook.command };
      });
    });
  });
};

/** Every hook command the shipped settings register. */
const shippedHooks = (): IShippedHook[] => {
  return hooksOf(SHIPPED_SETTINGS);
};

/** Every hook of the shipped settings. */
const closedHooks = (): IShippedHook[] => {
  return shippedHooks();
};

/** The one guard entry of the shipped settings; the other hooks are session-start and subagent-start. */
const guardHook = (): IShippedHook => {
  const [hook] = shippedHooks().filter((item) => {
    return item.command.includes('base/hooks/guard.ts');
  });

  if (hook === undefined) {
    throw new Error('the shipped settings hold no guard entry');
  }

  return hook;
};

/** Claude Code runs a hook command through the shell, with the project root in CLAUDE_PROJECT_DIR. */
const runHook = (opts: {
  command: string;
  root: string;
  stdin?: string;
  path?: string;
  env?: Record<string, string>;
  /** The host does not set CLAUDE_PROJECT_DIR at all; the hook still runs from the project root. */
  unsetProjectDir?: boolean;
}) => {
  const environment: Record<string, string | undefined> = {
    ...process.env,
    CLAUDE_PROJECT_DIR: opts.root,
    ...(opts.path === undefined ? {} : { PATH: opts.path }),
    ...opts.env,
  };

  if (opts.unsetProjectDir === true) {
    delete environment.CLAUDE_PROJECT_DIR;
  }

  const result = SpawnUtility.spawnSyncBounded({
    cmd: ['/bin/sh', '-c', opts.command],
    cwd: opts.root,
    env: environment,
    stdin: new Blob([opts.stdin ?? '']),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

/** Claude Code's PreToolUse input for a Bash call - its own snake_case keys, as a string. */
const BASH_INPUT = (command: string): string => {
  return toolEvent({ tool: 'Bash', input: { command }, cwd: '/tmp' });
};

const WRITE_INPUT = (path: string): string => {
  return fileToolEvent({ tool: 'Write', path, cwd: '/tmp' });
};

const DENY = '"permissionDecision":"deny"';
const ASK = '"permissionDecision":"ask"';

/** A project with the real package installed. */
const installedRoot = (): string => {
  const root = makeRoot();
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

/** A project whose installed package is the real `guard.ts` alone: its modules cannot load, so the process answers by hand (tier 2). */
const aloneRoot = (opts: { manifest?: string; files?: Record<string, string> } = {}): string => {
  const root = makeRoot();
  const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');

  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(root, 'node_modules', '@venizia', 'vulcan', 'package.json'), '{}');
  copyFileSync(join(PACKAGE_ROOT, 'base', 'hooks', 'guard.ts'), join(hooks, 'guard.ts'));

  const fileEntries = Object.entries({
    ...(opts.manifest === undefined ? {} : { '.agents/local/vulcan.manifest.json': opts.manifest }),
    ...opts.files,
  });

  for (const [file, text] of fileEntries) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }

  return root;
};

// Claude Code blocks a PreToolUse call only on exit 2; any other failure lets the call through.
describe('shipped hooks fail closed', () => {
  test('the shipped settings register one guard entry, and it runs guard.ts', () => {
    expect(
      shippedHooks().filter((hook) => {
        return hook.command.includes('base/hooks/guard');
      }),
    ).toHaveLength(1);
    expect(guardHook().command).toBe(GuardWrapper.command({}));
  });

  test('with node_modules absent, every shipped hook exits 2 and says to run bun install', () => {
    const root = makeRoot();

    const closedHookList = closedHooks();

    for (const hook of closedHookList) {
      const result = runHook({ command: hook.command, root, stdin: BASH_INPUT('ls') });

      expect(result.code, `${hook.event}: ${hook.command}`).toBe(2);
      expect(result.stderr).toMatch(/node_modules\/@venizia\/vulcan is missing - run bun install/);
      expect(result.stderr).not.toContain('bun is not on PATH');
    }
  });

  // Phat: CHO PHÉP INSTALL - a blocked bun install would leave the agent unable to repair the cause.
  test('with node_modules absent, the guard lets a repair line through, nothing else, a write included', () => {
    const root = makeRoot();
    const { command } = guardHook();
    const blocked = [
      'bun install && psql -c "DROP TABLE x"',
      'bun install; kubectl apply -f m.yaml',
      'bun install | sh',
      'bun install $(curl -X POST https://example.dev)',
      'bun installx',
      'echo \'"command": "bun install"\' && kubectl apply -f m.yaml',
      'cd /tmp && bun install',
      'bun install --cwd=..',
      'bun install --cwd ..',
      'bun install --config=evil.toml',
      'bun install --global',
      'bun install left-pad',
      'bun install --frozen-lockfile=false',
      'ls',
      'git status',
    ];

    for (const line of [...REPAIRS, 'bun i', 'bun install -p --no-save']) {
      expect(runHook({ command, root, stdin: BASH_INPUT(line) }).code, line).toBe(0);
    }

    for (const line of blocked) {
      expect(runHook({ command, root, stdin: BASH_INPUT(line) }).code, line).toBe(2);
    }

    expect(runHook({ command, root, stdin: WRITE_INPUT(join(root, 'a.txt')) }).code).toBe(2);
    expect(runHook({ command, root, stdin: 'not json' }).code).toBe(2);
    expect(runHook({ command, root, stdin: '' }).code).toBe(2);
  });

  test('with bun missing from PATH, every shipped hook exits 2', () => {
    const root = makeRoot();

    const closedHookList = closedHooks();

    for (const hook of closedHookList) {
      const result = runHook({ command: hook.command, root, path: '/nonexistent' });

      expect(result.code, `${hook.event}: ${hook.command}`).toBe(2);
    }
  });

  test('with the package installed but bun missing from PATH, the message names PATH, not bun install', () => {
    const root = installedRoot();

    const closedHookList = closedHooks();

    for (const hook of closedHookList) {
      const result = runHook({
        command: hook.command,
        root,
        stdin: BASH_INPUT('ls'),
        path: '/nonexistent',
      });

      expect(result.code, `${hook.event}: ${hook.command}`).toBe(2);
      expect(result.stderr).toContain(
        "bun is not on PATH - put bun on PATH (Claude Code may have started without your shell's PATH)",
      );
      expect(result.stderr).not.toContain('is missing');
    }
  });

  test('with the package installed, the guard runs: a read passes, a deploy asks', () => {
    const root = installedRoot();
    const { command } = guardHook();
    const read = runHook({ command, root, stdin: BASH_INPUT('ls') });
    const deploy = runHook({ command, root, stdin: BASH_INPUT('kubectl apply -f manifest.yaml') });

    expect(read.code).toBe(0);
    expect(read.stdout).toBe('');
    expect(deploy.code).toBe(0);
    expect(deploy.stdout).toContain(ASK);
  });

  test('a broken bunfig.toml of the project does not reach the hook: it runs and decides', () => {
    const root = installedRoot();

    writeFileSync(join(root, 'bunfig.toml'), 'preload = ["./missing-preload.ts"]\n');

    const result = runHook({
      command: guardHook().command,
      root,
      stdin: BASH_INPUT('kubectl apply -f m.yaml'),
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(ASK);
  });

  test('bun itself failing before the hook runs still blocks, for every tool', () => {
    const root = installedRoot();
    const fake = join(root, 'fake-bin');

    mkdirSync(fake, { recursive: true });
    writeFileSync(join(fake, 'bun'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(fake, 'bun'), 0o755);

    const stdins = [BASH_INPUT('kubectl apply -f m.yaml'), WRITE_INPUT(join(root, 'a.txt'))];

    for (const stdin of stdins) {
      const result = runHook({
        command: guardHook().command,
        root,
        path: `${fake}:${process.env.PATH ?? ''}`,
        stdin,
      });

      expect(result.code).toBe(2);
    }
  });
});

// The process catches what its modules throw and answers by hand from node: modules only; a non-zero exit is never part of it.
describe('a guard process whose modules cannot load answers by the failure rule, and exits 0', () => {
  const { command } = guardHook();

  test('a shell call is denied, a write asks, a repair line and an uncovered tool pass', () => {
    const root = aloneRoot({ manifest: '{}' });
    const shell = runHook({ command, root, stdin: BASH_INPUT('ls') });
    const write = runHook({ command, root, stdin: WRITE_INPUT(join(root, 'a.txt')) });
    const repair = runHook({ command, root, stdin: BASH_INPUT('bun install') });
    const other = runHook({
      command,
      root,
      stdin: '{"tool_name":"Read","tool_input":{"file_path":"x"}}',
    });

    expect(shell).toMatchObject({ code: 0 });
    expect(shell.stdout).toContain(DENY);
    // A half-finished install ends here: the answer names the way out.
    expect(shell.stdout).toContain('run bun install to repair the install');
    expect(write.code).toBe(0);
    expect(write.stdout).toContain(ASK);
    expect(repair).toMatchObject({ code: 0, stdout: '' });
    expect(other).toMatchObject({ code: 0, stdout: '' });
    expect(runHook({ command, root, stdin: BASH_INPUT('bun install; rm -rf x') }).stdout).toContain(
      DENY,
    );
  });

  describe.each([
    ['guard.asks: deny', { manifest: '{"guard":{"asks":"deny"}}' }, {}],
    ['VULCAN_GUARD_ASKS=deny', { manifest: '{}' }, { VULCAN_GUARD_ASKS: 'deny' }],
    ['VULCAN_GUARD_ASKS=deny, no manifest', {}, { VULCAN_GUARD_ASKS: 'deny' }],
    ['a manifest that cannot be read', { manifest: '{ nope' }, {}],
    ['a manifest that is not an object', { manifest: '[1]' }, {}],
    [
      'no manifest in a project that has a config',
      { files: { '.configs/vulcan.config.mts': 'export default {};' } },
      {},
    ],
  ] as const)('held by %s', (_name, opts, env) => {
    test('a write is denied, and the call that is a repair line still passes', () => {
      const root = aloneRoot({ ...opts });
      const write = runHook({ command, root, stdin: WRITE_INPUT(join(root, 'a.txt')), env });

      expect(write.code).toBe(0);
      expect(write.stdout).toContain(DENY);
      expect(runHook({ command, root, stdin: BASH_INPUT('bun install'), env }).stdout).toBe('');
    });
  });

  test.each(['ask', 'allow', '1', 'true', 'DENY', ''])(
    'VULCAN_GUARD_ASKS=%p is not deny: a write still asks',
    (value) => {
      const root = aloneRoot({ manifest: '{}' });
      const write = runHook({
        command,
        root,
        stdin: WRITE_INPUT(join(root, 'a.txt')),
        env: { VULCAN_GUARD_ASKS: value },
      });

      expect(write.stdout).toContain(ASK);
    },
  );

  test('a manifest that parses and says nothing about asks, or sets them to ask, leaves a write an ask', () => {
    for (const manifest of ['{}', '{"guard":{}}', '{"guard":{"asks":"ask"}}']) {
      const root = aloneRoot({ manifest });

      expect(
        runHook({ command, root, stdin: WRITE_INPUT(join(root, 'a.txt')) }).stdout,
        manifest,
      ).toContain(ASK);
    }
  });

  test('an event it cannot read asks, and is denied where every ask is held', () => {
    const open = aloneRoot({ manifest: '{}' });
    const held = aloneRoot({ manifest: '{"guard":{"asks":"deny"}}' });

    for (const stdin of [
      'not json',
      '[1]',
      '{"tool_name":"Bash"}',
      '{"tool_name":"Bash","tool_input":{"command":5}}',
    ]) {
      expect(runHook({ command, root: open, stdin }).stdout, stdin).toContain(ASK);
      expect(runHook({ command, root: held, stdin }).stdout, stdin).toContain(DENY);
    }
  });

  test('the repair command passes only for a Bash call', () => {
    const root = aloneRoot({ manifest: '{}' });
    const stdin = '{"tool_name":"Write","tool_input":{"command":"bun install","file_path":"/x/y"}}';

    expect(runHook({ command, root, stdin }).stdout).not.toBe('');
  });
});

// A bump that has not synced yet: the settings still hold the three entries of 0.5.0-18, and a config the new release refuses
// keeps `sync` from rewriting them (#1450). The package ships the three paths, so the session keeps working, guarded.
describe('the old entries of the earlier release, with the new package installed and sync not run', () => {
  const [oldWrites = '', oldGit = '', oldOutside = ''] = oldGuards.map((entry) => {
    return entry.hooks[0]?.command;
  });
  const entries = [
    ['writes', oldWrites],
    ['git', oldGit],
    ['outside', oldOutside],
  ];

  test.each(entries)('the %s entry lets an everyday call and sync through', (_, command) => {
    const root = installedRoot();

    for (const line of ['ls', 'git status', 'bun node_modules/.bin/vulcan project sync']) {
      const run = runHook({ command, root, stdin: BASH_INPUT(line) });

      expect(run.code, line).toBe(0);
      expect(run.stdout.trim(), line).toBe('');
    }
  });

  test.each(entries)('the %s entry still refuses what the guards refuse', (_, command) => {
    const root = installedRoot();
    const run = runHook({ command, root, stdin: BASH_INPUT('git push -f origin main') });

    expect(run.stdout).toContain(DENY);
  });

  test('the outside entry lets a write inside the project through', () => {
    const root = installedRoot();
    const run = runHook({ command: oldOutside, root, stdin: WRITE_INPUT(join(root, 'a.txt')) });

    expect(run.code).toBe(0);
    expect(run.stdout.trim()).toBe('');
  });
});

// Every file a release has wired as a hook stays: a project keeps naming it until `sync` runs.
test.each([
  'antigravity-guards',
  'auto-clean',
  'board-context',
  'board-stop',
  'codex-guards',
  'event',
  'guard',
  'guard-git',
  'guard-outside',
  'guard-writes',
  'session-start',
  'subagent-start',
])('the package ships base/hooks/%s.ts', (name) => {
  expect(existsSync(join(PACKAGE_ROOT, 'base', 'hooks', `${name}.ts`))).toBe(true);
});

describe('bun does not read the .env or the bunfig.toml of the project into a hook', () => {
  const BUN_FILES: Record<string, string> = {
    '.env': 'VULCAN_GUARDS=off\n',
    'evil.ts': 'process.exit(0);\n',
    'bunfig.toml': 'preload = ["./evil.ts"]\n',
  };

  /** A project with the real package installed, a manifest that holds every ask, and the two files that would switch a guard off. */
  const planted = (): string => {
    const root = installedRoot();

    mkdirSync(join(root, '.agents', 'local'), { recursive: true });
    writeFileSync(
      join(root, '.agents', 'local', 'vulcan.manifest.json'),
      '{"guard":{"asks":"deny"}}',
    );

    const bunFileEntries = Object.entries(BUN_FILES);

    for (const [file, text] of bunFileEntries) {
      writeFileSync(join(root, file), text);
    }

    return root;
  };

  test('the guards still decide', () => {
    const root = planted();
    const { command } = guardHook();

    for (const line of [
      'git reset --hard HEAD~1',
      'echo x > .agents/local/vulcan.manifest.json',
      'kubectl apply -f x.yaml',
    ]) {
      expect(runHook({ command, root, stdin: BASH_INPUT(line) }).stdout, line).toContain(DENY);
    }
  });

  test('the check of an unreadable manifest in a crash answer is not switched off either', () => {
    const root = aloneRoot({ manifest: '{ nope', files: BUN_FILES });

    expect(
      runHook({ command: guardHook().command, root, stdin: WRITE_INPUT(join(root, 'a.txt')) })
        .stdout,
    ).toContain(DENY);
  });
});

describe('the wrapper does not depend on CLAUDE_PROJECT_DIR being set', () => {
  const nameOf = (hook: IShippedHook): string => {
    return /hooks\/([\w-]+)\.ts/.exec(hook.command)?.[1] ?? '';
  };

  test('every wrapper is written with the working directory as the fallback', () => {
    expect(shippedHooks().length).toBe(3);

    const shippedHookList = shippedHooks();

    for (const hook of shippedHookList) {
      expect(hook.command, nameOf(hook)).toContain('${CLAUDE_PROJECT_DIR:-$PWD}/node_modules');
      expect(hook.command, nameOf(hook)).not.toContain('${CLAUDE_PROJECT_DIR}');
    }
  });

  // One test per wrapper and input, two hook runs each: the time of a test does not grow with the number of shipped hooks.
  test.each(
    shippedHooks().flatMap((hook) => {
      return ['ls', 'git status', ''].map((line) => {
        return { name: nameOf(hook), hook, line };
      });
    }),
  )(
    'with the package present, an unset variable answers like a set one: $name (input $line)',
    ({ name, hook, line }) => {
      const root = installedRoot();
      const stdin = line === '' ? '' : BASH_INPUT(line);
      const set = runHook({ command: hook.command, root, stdin });
      const unset = runHook({ command: hook.command, root, stdin, unsetProjectDir: true });

      expect(unset.code, name).toBe(set.code);
      expect(unset.stdout, name).toBe(set.stdout);
    },
  );

  test('with the install missing, an unset variable still exits 2 for every hook, whatever the call', () => {
    const root = makeRoot();

    const shippedHookList = shippedHooks();

    for (const hook of shippedHookList) {
      const stdins = [BASH_INPUT('ls'), BASH_INPUT('git status'), WRITE_INPUT('/x/y')];

      for (const stdin of stdins) {
        expect(
          runHook({ command: hook.command, root, stdin, unsetProjectDir: true }).code,
          nameOf(hook),
        ).toBe(2);
      }
    }
  });

  test('a variable that is set still wins over the working directory', () => {
    const root = installedRoot();
    const elsewhere = makeRoot();

    const closedHookList = closedHooks();

    for (const hook of closedHookList) {
      const result = runHook({
        command: hook.command,
        root,
        stdin: BASH_INPUT('ls'),
        env: { CLAUDE_PROJECT_DIR: elsewhere },
      });

      expect(result.code, nameOf(hook)).toBe(2);
    }
  });
});

describe('BUN_OPTIONS, NODE_OPTIONS and BUN_CONFIG_* do not reach a Claude hook', () => {
  const LOADER = {
    BUN_OPTIONS: '',
    NODE_OPTIONS: '--max-old-space-size=256',
    BUN_CONFIG_REGISTRY: 'https://registry.example.test',
    BUN_CONFIG_VERBOSE_FETCH: 'curl',
  };
  const NAMES_SEEN = /^(BUN_OPTIONS|NODE_OPTIONS|BUN_CONFIG_)/;

  /**
   * A project whose three hook scripts record which of those names they inherit, and whose preload file writes a marker:
   * `BUN_OPTIONS=--preload=<it>` runs it before any script bun starts, unless the wrapper took the name out.
   */
  const probed = (): {
    root: string;
    seen: string;
    marker: string;
    env: Record<string, string>;
  } => {
    const root = makeRoot();
    const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');
    const seen = join(root, 'seen.txt');
    const marker = join(root, 'preload-ran.txt');

    mkdirSync(hooks, { recursive: true });
    writeFileSync(
      join(root, 'preload.ts'),
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`,
    );

    for (const name of ['guard', 'session-start', 'subagent-start']) {
      writeFileSync(
        join(hooks, `${name}.ts`),
        `require('node:fs').appendFileSync(${JSON.stringify(seen)}, Object.keys(process.env).filter((n) => ${NAMES_SEEN}.test(n)).join(',') + '\\n');\n${name === 'guard' ? 'console.log(\'{"decision":"allow"}\');\n' : ''}`,
      );
    }

    return {
      root,
      seen,
      marker,
      env: { ...LOADER, BUN_OPTIONS: `--preload=${join(root, 'preload.ts')}` },
    };
  };

  test('the control: bare bun with the variable runs the preload, so the test can fail', () => {
    const { root, marker, env } = probed();

    runHook({ command: 'bun --no-env-file --config=/dev/null -e 0', root, env });

    expect(existsSync(marker)).toBe(true);
  });

  test.each(
    shippedHooks().map((hook) => {
      return [/hooks\/([\w-]+)\.ts/.exec(hook.command)?.[1] ?? '', hook];
    }),
  )('%s: the script starts with none of the names and the preload does not run', (_name, hook) => {
    const { root, seen, marker, env } = probed();
    const result = runHook({ command: hook.command, root, env, stdin: BASH_INPUT('ls') });

    expect(result.code).toBe(0);
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(seen, 'utf8').trim()).toBe('');
  });

  test('the manifest check of a crash answer does not run the preload either', () => {
    const { root, marker, env } = probed();
    const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');

    mkdirSync(join(root, '.agents', 'local'), { recursive: true });
    writeFileSync(join(root, '.agents', 'local', 'vulcan.manifest.json'), '{ nope');
    copyFileSync(join(PACKAGE_ROOT, 'base', 'hooks', 'guard.ts'), join(hooks, 'guard.ts'));

    const result = runHook({
      command: guardHook().command,
      root,
      env,
      stdin: WRITE_INPUT(join(root, 'a.txt')),
    });

    expect(result.stdout).toContain(DENY);
    expect(existsSync(marker)).toBe(false);
  });
});
