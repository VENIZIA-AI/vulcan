import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AgentTable } from '../../agents/index.ts';
import { EventActorNames, EventStore } from '../../events/index.ts';
import { EventInput, WireRecord } from '../../events/event-input.ts';
import vulcanEvents from '../../../base/extensions/vulcan-events.ts';
import fixture from '../fixtures/omp-events-19.0.1.json';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '../../..');

const SESSION = fixture.context.sessionId;

const ACTOR = `omp:${SESSION.slice(0, 8)}`;

const isRecordValue = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null;
};

const MANIFEST = JSON.stringify({ project: { key: 'ACME' }, events: { log: true } });

interface IContext {
  cwd: string;
  sessionManager: { getSessionId: () => string };
  model: { id: string };
}

type THandler = (event: unknown, context: IContext) => unknown;

/** The handlers the extension registers on a host, by omp's event name. */
const handlersOf = (): Map<string, THandler> => {
  const handlers = new Map<string, THandler>();

  vulcanEvents({
    on: (name, handler) => {
      return handlers.set(name, handler);
    },
  });

  return handlers;
};

const contextOf = (cwd: string): IContext => {
  return {
    cwd,
    sessionManager: {
      getSessionId: () => {
        return SESSION;
      },
    },
    model: { id: fixture.context.modelId },
  };
};

const fire = async (opts: {
  handlers: Map<string, THandler>;
  name: string;
  event: unknown;
  cwd: string;
}): Promise<void> => {
  await opts.handlers.get(opts.name)?.(opts.event, contextOf(opts.cwd));
};

/** A project with the package installed and the event log on. */
const installedProject = (): string => {
  const root = createProject({
    files: { 'package.json': '{}', '.agents/local/vulcan.manifest.json': MANIFEST },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

/** A project whose installed `event.ts` is a script that appends a line to `count.log` and then runs `body`; `bun` is the real one. */
const countingProject = (
  opts: { body?: string } = {},
): { root: string; count: () => number; records: () => Record<string, unknown>[] } => {
  const root = createProject({
    files: { 'package.json': '{}', '.agents/local/vulcan.manifest.json': MANIFEST },
  });
  const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');
  const log = join(root, 'count.log');

  mkdirSync(hooks, { recursive: true });
  writeFileSync(
    join(hooks, 'event.ts'),
    `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(log)}, 'x\\n');\nappendFileSync(${JSON.stringify(`${log}.stdin`)}, (await Bun.stdin.text()) + '\\n');\n${opts.body ?? ''}\n`,
  );

  return {
    root,
    count: () => {
      return existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
    },
    records: () => {
      return existsSync(`${log}.stdin`)
        ? readFileSync(`${log}.stdin`, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => {
              return JSON.parse(line);
            })
        : [];
    },
  };
};

const withEnv = async (opts: {
  env: Record<string, string>;
  run: () => Promise<void>;
}): Promise<void> => {
  const before = Object.fromEntries(
    Object.keys(opts.env).map((name) => {
      return [name, process.env[name]];
    }),
  );

  Object.assign(process.env, opts.env);

  try {
    await opts.run();
  } finally {
    const beforeEntries = Object.entries(before);

    for (const [name, value] of beforeEntries) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
};

describe('EventInput maps the events of omp 19.0.1 onto the Claude record', () => {
  const parse = (payload: Record<string, unknown>) => {
    return EventInput.parse({ agent: 'omp', text: JSON.stringify(payload), hookCwd: '/hook' });
  };

  const base = { sessionId: SESSION, cwd: '/work/project', root: '/work/project' };

  test('session_start: a SessionStart with the session, the model, the actor and the project', () => {
    const parsed = parse({ ...base, event: 'session_start', model: fixture.context.modelId });

    expect(parsed).toEqual({
      actor: ACTOR,
      source: 'omp-hook',
      root: '/work/project',
      input: WireRecord.of({
        hookEventName: 'SessionStart',
        sessionId: SESSION,
        cwd: '/work/project',
        model: fixture.context.modelId,
      }),
    });
  });

  test.each([
    ['bash', { command: 'git commit -m x' }, 'Bash', { command: 'git commit -m x' }],
    ['write', { path: 'b.txt', content: 'secret' }, 'Write', { filePath: 'b.txt' }],
    ['edit', { path: 'a.txt', edits: ['secret'] }, 'Edit', { filePath: 'a.txt' }],
  ])(
    'tool_result of %s is a PostToolUse of %s; no content or body is carried',
    (toolName, input, tool, wired) => {
      const parsed = parse({ ...base, event: 'tool_result', toolName, input });

      expect(parsed?.input).toEqual(
        WireRecord.of({
          hookEventName: 'PostToolUse',
          sessionId: SESSION,
          cwd: '/work/project',
          toolName: tool,
          toolInput: wired,
        }),
      );
      expect(JSON.stringify(parsed)).not.toContain('secret');
    },
  );

  test('every other tool, event and text logs nothing; the actor is never a named card', () => {
    const toolNames = fixture.tools.filter((name) => {
      return !['bash', 'write', 'edit'].includes(name);
    });

    for (const toolName of toolNames) {
      expect(
        parse({ ...base, event: 'tool_result', toolName, input: {} })?.input,
        toolName,
      ).toBeUndefined();
    }

    expect(parse({ ...base, event: 'agent_end' })?.input).toBeUndefined();
    expect(EventInput.parse({ agent: 'omp', text: 'not json', hookCwd: '/h' })).toBeUndefined();
    expect(EventActorNames.isNamed({ actor: ACTOR })).toBe(false);
  });

  test('no root in the record: the folder the hook runs from', () => {
    expect(parse({ event: 'agent_end', sessionId: SESSION })?.root).toBe('/hook');
  });
});

describe('the omp events extension', () => {
  test('a session start and a commit reach the log of the project, with the omp actor and session', async () => {
    const root = installedProject();
    const handlers = handlersOf();
    const { events } = fixture;

    EventStore.open({ root }).close();

    await fire({ handlers, name: 'session_start', event: events.sessionStart, cwd: root });
    await fire({ handlers, name: 'tool_result', event: events.bashResult, cwd: root });
    await fire({ handlers, name: 'agent_end', event: events.agentEnd, cwd: root });

    const lines = EventStore.readAll({ root }).events;
    const start = lines.find((line) => {
      return line.type === 'session-start';
    });

    expect(start?.actor).toBe(ACTOR);
    expect(start?.source).toBe('omp-hook');
    expect(start?.summary).toBe(fixture.context.modelId);
  });

  test('each event spawns once; a read, a failed call and a call with no input spawn nothing', async () => {
    const { root, count } = countingProject();
    const handlers = handlersOf();
    const { events } = fixture;

    await fire({ handlers, name: 'session_start', event: events.sessionStart, cwd: root });
    await fire({ handlers, name: 'tool_result', event: events.writeResult, cwd: root });
    await fire({ handlers, name: 'tool_result', event: events.readResult, cwd: root });
    await fire({ handlers, name: 'tool_result', event: events.bashResult, cwd: root });
    await fire({
      handlers,
      name: 'tool_result',
      event: { ...events.bashResult, isError: true },
      cwd: root,
    });
    await fire({
      handlers,
      name: 'tool_result',
      event: { ...events.bashResult, input: undefined },
      cwd: root,
    });
    await fire({ handlers, name: 'tool_result', event: 'not a record', cwd: root });
    await fire({ handlers, name: 'agent_end', event: events.agentEnd, cwd: root });

    expect(count()).toBe(3);
  });

  test('the hook gets the command or the path and nothing else of the input: never the content of a write', async () => {
    const { root, records } = countingProject();
    const handlers = handlersOf();

    await fire({ handlers, name: 'tool_result', event: fixture.events.writeResult, cwd: root });
    await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

    const [record] = records();

    expect(record?.input).toEqual({ path: 'b.txt' });
    expect(JSON.stringify(records())).not.toContain('hello');
  });

  test('a bash call that names a cwd is recorded in that folder, resolved against the session folder', async () => {
    const { root, records } = countingProject();
    const handlers = handlersOf();

    await fire({
      handlers,
      name: 'tool_result',
      event: { ...fixture.events.bashResult, input: { command: 'git commit -m x', cwd: '../dep' } },
      cwd: root,
    });
    await fire({ handlers, name: 'tool_result', event: fixture.events.bashResult, cwd: root });
    await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

    const commandOf = (record: Record<string, unknown>): unknown => {
      return isRecordValue(record.input) ? record.input.command : undefined;
    };

    const named = records().find((record) => {
      return commandOf(record) === 'git commit -m x';
    });
    const plain = records().find((record) => {
      return commandOf(record) !== 'git commit -m x';
    });

    expect(named).toMatchObject({
      cwd: resolve(root, '../dep'),
      root,
      input: { command: 'git commit -m x' },
    });
    expect(plain).toMatchObject({ cwd: root, root });
  });

  test('a record with the bash cwd of another folder is mapped with that cwd, and the hook bounds it', () => {
    const parsed = EventInput.parse({
      agent: 'omp',
      text: JSON.stringify({
        event: 'tool_result',
        toolName: 'bash',
        input: { command: 'git commit -m x' },
        sessionId: SESSION,
        cwd: '/work/dep',
        root: '/work/project',
      }),
      hookCwd: '/hook',
    });

    expect(parsed?.input).toEqual(
      WireRecord.of({
        hookEventName: 'PostToolUse',
        sessionId: SESSION,
        cwd: '/work/dep',
        toolName: 'Bash',
        toolInput: { command: 'git commit -m x' },
      }),
    );
  });

  test('agent_end waits for the spawns it started', async () => {
    const { root, count } = countingProject({
      body: 'await Bun.sleep(400);\nawait Bun.write(process.argv[1] + ".done", "1");',
    });
    const handlers = handlersOf();

    await fire({ handlers, name: 'session_start', event: fixture.events.sessionStart, cwd: root });
    await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

    expect(count()).toBe(1);
    expect(existsSync(join(root, 'node_modules/@venizia/vulcan/base/hooks/event.ts.done'))).toBe(
      true,
    );
  });

  test('a VULCAN_EVENTS_WAIT_MS above five seconds does not lengthen the wait', async () => {
    const { root } = countingProject({ body: 'await Bun.sleep(60000);' });
    const handlers = handlersOf();

    await withEnv({
      env: { VULCAN_EVENTS_WAIT_MS: '600000' },
      run: async () => {
        await fire({
          handlers,
          name: 'session_start',
          event: fixture.events.sessionStart,
          cwd: root,
        });

        const started = Date.now();

        await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

        expect(Date.now() - started).toBeLessThan(8000);
      },
    });
  }, 20_000);

  test('the wait at agent_end is capped: a spawn that hangs does not hold the agent', async () => {
    const { root } = countingProject({ body: 'await Bun.sleep(60000);' });
    const handlers = handlersOf();

    await withEnv({
      env: { VULCAN_EVENTS_WAIT_MS: '300' },
      run: async () => {
        await fire({
          handlers,
          name: 'session_start',
          event: fixture.events.sessionStart,
          cwd: root,
        });

        const started = Date.now();

        await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

        expect(Date.now() - started).toBeLessThan(3000);
      },
    });
  });

  test('a spawn that cannot start (no bun on PATH) throws nothing and holds nothing', async () => {
    const root = installedProject();
    const handlers = handlersOf();

    await withEnv({
      env: { PATH: '/nonexistent' },
      run: async () => {
        await fire({
          handlers,
          name: 'session_start',
          event: fixture.events.sessionStart,
          cwd: root,
        });
        await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });
      },
    });

    expect(EventStore.readAll({ root }).events).toHaveLength(0);
  });

  test('a project with no package installed spawns nothing', async () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const handlers = handlersOf();

    await fire({ handlers, name: 'session_start', event: fixture.events.sessionStart, cwd: root });
    await fire({ handlers, name: 'agent_end', event: fixture.events.agentEnd, cwd: root });

    expect(existsSync(join(root, '.agents/local/vulz.db'))).toBe(false);
  });

  test('the parent killed right after agent_end keeps the last line', async () => {
    const root = installedProject();
    const script = join(root, 'run.ts');
    const extension = join(PACKAGE_ROOT, 'base/extensions/vulcan-events.ts');

    writeFileSync(
      script,
      `import vulcanEvents from ${JSON.stringify(extension)};
const handlers = new Map<string, (event: unknown, context: { cwd: string }) => unknown>();
vulcanEvents({ on: (name, handler) => handlers.set(name, handler) });
const context = { cwd: ${JSON.stringify(root)}, sessionManager: { getSessionId: () => ${JSON.stringify(SESSION)} }, model: { id: 'm' } };
await handlers.get('session_start')?.({ type: 'session_start' }, context);
await handlers.get('agent_end')?.({ type: 'agent_end' }, context);
process.kill(process.pid, 'SIGKILL');
`,
    );

    const run = Bun.spawnSync({
      cmd: [process.execPath, script],
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(run.signalCode).toBe('SIGKILL');
    expect(
      EventStore.readAll({ root }).events.filter((line) => {
        return line.type === 'session-start';
      }),
    ).toHaveLength(1);
  });
});

describe('sync writes the events extension for omp', () => {
  test('the table gives omp an events file beside its guards file, and no other agent one', () => {
    const entries = AgentTable.read();
    const omp = entries.find((entry) => {
      return entry.id === 'omp';
    });

    expect(omp && AgentTable.eventsExtensionOf({ entry: omp })).toBe(
      '.omp/hooks/pre/vulcan-events.ts',
    );
    expect(
      entries
        .filter((entry) => {
          return entry.id !== 'omp';
        })
        .map((entry) => {
          return AgentTable.eventsExtensionOf({ entry });
        })
        .filter(Boolean),
    ).toEqual([]);
  });

  test('the template is executable text that starts with the sync marker', () => {
    const text = readFileSync(join(PACKAGE_ROOT, 'base/extensions/vulcan-events.ts'), 'utf8');

    expect(text.startsWith('// Written by `vulcan project sync`')).toBe(true);
  });
});

describe('EventInput maps omp tool_call records before a write or an edit', () => {
  const base = { sessionId: SESSION, cwd: '/work/project', root: '/work/project' };

  const call = (payload: Record<string, unknown>) => {
    return EventInput.parse({ agent: 'omp', text: JSON.stringify(payload), hookCwd: '/hook' });
  };

  test.each([
    ['write', 'Write'],
    ['edit', 'Edit'],
  ])(
    'tool_call of %s is a PreToolUse of %s with the path as file_path and the session',
    (toolName, tool) => {
      const parsed = call({ ...base, event: 'tool_call', toolName, input: { path: 'src/a.ts' } });

      expect(parsed).toEqual({
        actor: ACTOR,
        source: 'omp-hook',
        root: '/work/project',
        input: WireRecord.of({
          hookEventName: 'PreToolUse',
          sessionId: SESSION,
          cwd: '/work/project',
          toolName: tool,
          toolInput: { filePath: 'src/a.ts' },
        }),
      });
    },
  );

  test('tool_call of read gives no input', () => {
    const parsed = call({
      ...base,
      event: 'tool_call',
      toolName: 'read',
      input: { path: 'src/a.ts' },
    });

    expect(parsed?.input).toBeUndefined();
  });

  test('tool_call of bash is not read: the rules hook asks about a file, never a command', () => {
    const parsed = call({
      ...base,
      event: 'tool_call',
      toolName: 'bash',
      input: { command: 'git status' },
    });

    expect(parsed?.input).toBeUndefined();
  });

  test('tool_result of write is still a PostToolUse', () => {
    const parsed = call({
      ...base,
      event: 'tool_result',
      toolName: 'write',
      input: { path: 'src/a.ts' },
    });

    expect(parsed).toMatchObject({
      input: WireRecord.of({
        hookEventName: 'PostToolUse',
        sessionId: SESSION,
        cwd: '/work/project',
        toolName: 'Write',
        toolInput: { filePath: 'src/a.ts' },
      }),
    });
  });
});

describe('the omp events extension: tool_call asks the rules hook', () => {
  const rulesProject = (): string => {
    const root = installedProject();

    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'x.ts'), 'export const x = 1;\n');

    return root;
  };

  test('a write of a src file gets one line of context the first time and nothing the second time', async () => {
    const root = rulesProject();
    const handler = handlersOf().get('tool_call');
    const input = { path: join(root, 'src', 'x.ts') };

    const first = await handler?.({ toolName: 'write', input }, contextOf(root));
    const second = await handler?.({ toolName: 'write', input }, contextOf(root));

    expect(first).toEqual({ block: true, reason: expect.stringContaining('rules search') });
    expect(second).toBeUndefined();

    const shown = EventStore.readAll({ root }).events.find((line) => {
      return line.type === 'rules-shown';
    });

    expect(shown?.source).toBe('omp-hook');
  });

  test('an edit of a src file is asked too; a read and an input with no string path are not', async () => {
    const root = rulesProject();
    const handler = handlersOf().get('tool_call');
    const path = join(root, 'src', 'x.ts');

    const read = await handler?.({ toolName: 'read', input: { path } }, contextOf(root));
    const noPath = await handler?.({ toolName: 'write', input: {} }, contextOf(root));
    const numberPath = await handler?.({ toolName: 'write', input: { path: 7 } }, contextOf(root));
    const edit = await handler?.({ toolName: 'edit', input: { path } }, contextOf(root));

    expect(read).toBeUndefined();
    expect(noPath).toBeUndefined();
    expect(numberPath).toBeUndefined();
    expect(edit).toEqual({ block: true, reason: expect.stringContaining('rules search') });
  });

  test('a relative path is resolved against the session folder: a react package under it is no kind', async () => {
    const root = rulesProject();
    const web = join(root, 'packages', 'web');
    const handler = handlersOf().get('tool_call');

    mkdirSync(join(web, 'src'), { recursive: true });
    writeFileSync(join(web, 'package.json'), JSON.stringify({ dependencies: { react: '1' } }));
    writeFileSync(join(web, 'src', 'x.ts'), 'export const x = 1;\n');

    const inWeb = await handler?.(
      { toolName: 'write', input: { path: 'src/x.ts' } },
      contextOf(web),
    );
    const atRoot = await handler?.(
      { toolName: 'write', input: { path: 'src/x.ts' } },
      contextOf(root),
    );

    expect(inWeb).toBeUndefined();
    expect(atRoot).toEqual({ block: true, reason: expect.stringContaining('rules search') });
  });
});
