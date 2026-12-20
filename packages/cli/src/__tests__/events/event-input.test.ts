import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EventInput, WireRecord } from '../../events/event-input.ts';
import {
  EventActorNames,
  EventHook,
  EventLog,
  EventStore,
  SessionMark,
  VulzLogger,
} from '../../events/index.ts';
import events from '../fixtures/antigravity-events-1.5.25.json';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE = join(import.meta.dir, '../../..');

const HOOKS = join(PACKAGE, 'base', 'hooks');

const ROOT = '/work/project';

const CHILD = '22222222-2222-4222-8222-222222222222';

/** A payload agy 1.5.25 sent, recorded and sanitized (`__ROOT__` is the project); `changes` overrides top-level fields. */
const recorded = (opts: {
  name: keyof typeof events;
  root?: string;
  changes?: Record<string, unknown>;
}): string => {
  return JSON.stringify({
    ...JSON.parse(JSON.stringify(events[opts.name]).replaceAll('__ROOT__', opts.root ?? ROOT)),
    ...opts.changes,
  });
};

const parse = (opts: { name: keyof typeof events; changes?: Record<string, unknown> }) => {
  return EventInput.parse({
    agent: 'antigravity',
    text: recorded(opts),
    hookCwd: join(ROOT, '.agents'),
  });
};

describe('EventInput reads Claude Code as it always did', () => {
  test('the payload is the record, nothing is added, and text that is not an object is unreadable', () => {
    const payload = WireRecord.of({ hookEventName: 'SessionStart', sessionId: 's', cwd: '/p' });

    expect(
      EventInput.parse({ agent: 'claude', text: JSON.stringify(payload), hookCwd: '/h' }),
    ).toEqual({
      input: payload,
    });

    for (const text of ['not json', '[]', '7', '']) {
      expect(EventInput.parse({ agent: 'claude', text, hookCwd: '/h' }), text).toBeUndefined();
    }
  });
});

describe('EventInput maps the events of agy 1.5.25 onto the Claude record', () => {
  test('SessionStart: the session is the root conversation, the model is kept, the project is the workspace', () => {
    const parsed = parse({ name: 'sessionStart' });

    expect(parsed?.root).toBe(ROOT);
    expect(parsed?.actor).toMatch(/^antigravity:[0-9a-f]{8}$/);
    expect(parsed?.input).toMatchObject(
      WireRecord.of({
        hookEventName: 'SessionStart',
        sessionId: events.sessionStart.rootConversationId,
        model: events.sessionStart.modelName,
      }),
    );
    expect(EventHook.map({ input: parsed?.input })?.type).toBe('session-start');
  });

  test.each([
    ['runCommand', 'Bash', { command: 'ls' }],
    ['writeFile', 'Write', WireRecord.of({ filePath: `${ROOT}/b.txt` })],
    ['editFile', 'Edit', undefined],
  ] as const)('%s is the %s tool, with the one field EventHook reads', (name, tool, input) => {
    const parsed = parse({ name });

    expect(parsed?.input).toMatchObject(
      WireRecord.of({ hookEventName: 'PostToolUse', toolName: tool }),
    );

    if (input !== undefined) {
      expect(parsed?.input?.tool_input).toMatchObject(input);
    }
  });

  test('send_message is a message to its recipient, and EventHook logs it as msg-sent', () => {
    const parsed = parse({ name: 'sendMessage' });

    expect(parsed?.input).toMatchObject(
      WireRecord.of({
        toolName: 'SendMessage',
        toolInput: { message: 'a message body', to: 'antigravity:11111111' },
      }),
    );
    expect(EventHook.map({ input: parsed?.input })?.type).toBe('msg-sent');
  });

  test('invoke_subagent is a subagent start: the role and the first eight characters of its id', () => {
    const parsed = parse({ name: 'invokeSubagent' });

    expect(parsed?.input).toMatchObject(
      WireRecord.of({
        hookEventName: 'SubagentStart',
        agentType: 'File Writer',
        agentId: '22222222',
      }),
    );
    expect(EventHook.map({ input: parsed?.input })).toMatchObject({
      type: 'subagent-start',
      summary: 'File Writer 22222222',
    });
  });

  test('a read, a Stop and an event agy fires that is not logged have nothing to log, and are readable', () => {
    expect(parse({ name: 'readFile' })?.input).toBeUndefined();
    expect(parse({ name: 'stop' })?.input).toBeUndefined();
    expect(parse({ name: 'stop' })?.root).toBe(ROOT);
  });

  test.each(['runCommand', 'writeFile', 'sendMessage', 'invokeSubagent'] as const)(
    'a %s agy reports as failed logs nothing',
    (name) => {
      expect(parse({ name, changes: { error: 'exit status 1' } })?.input).toBeUndefined();
    },
  );

  test('a recipient joins to its own lines: antigravity: and the start of its id', () => {
    expect(parse({ name: 'sendMessage' })?.input?.tool_input).toMatchObject({
      to: `antigravity:${events.sendMessage.rootConversationId.slice(0, 8)}`,
    });
  });

  test("a child's event belongs to its parent's session and is written by the child", () => {
    const parsed = parse({ name: 'writeFile', changes: { conversationId: CHILD } });

    expect(parsed?.input?.session_id).toBe(events.writeFile.rootConversationId);
    expect(parsed?.actor).toBe('antigravity:22222222');
  });

  test('a Cwd the call names is where it ran', () => {
    const base = events.runCommand;
    const withCwd = EventInput.parse({
      agent: 'antigravity',
      text: JSON.stringify({
        ...base,
        toolCall: { ...base.toolCall, args: { ...base.toolCall.args, Cwd: `${ROOT}/sub` } },
      }).replaceAll('__ROOT__', ROOT),
      hookCwd: join(ROOT, '.agents'),
    });

    expect(withCwd?.input?.cwd).toBe(`${ROOT}/sub`);
    expect(withCwd?.root).toBe(ROOT);
  });

  test('the project is the folder above the hooks file, not a workspace that may be another project', () => {
    const parsed = parse({ name: 'runCommand', changes: { workspacePaths: ['/other', ROOT] } });

    expect(parsed?.root).toBe(ROOT);
  });

  test('what a tool wrote or said is never in the record', () => {
    const text = JSON.stringify(parse({ name: 'writeFile' })?.input);

    expect(text).not.toContain('(text)');
    expect(text).not.toContain('(the result)');
  });
});

describe('EventInput.render', () => {
  const block = {
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'a line' },
  };

  test('Claude Code gets the JSON block; Antigravity gets the injectSteps object its hooks documentation names', () => {
    expect(EventInput.render({ agent: 'claude', block })).toBe(JSON.stringify(block));
    expect(JSON.parse(EventInput.render({ agent: 'antigravity', block }))).toEqual({
      injectSteps: [{ systemMessage: { systemMessage: 'a line' } }],
    });
  });
});

describe('the actor of an agy session', () => {
  test('is no name: no card on the board for a session or a child agent', () => {
    expect(EventActorNames.isNamed({ actor: 'antigravity:11111111' })).toBe(false);
    expect(EventActorNames.isNamed({ actor: 'claude:11111111' })).toBe(false);
    expect(EventActorNames.isNamed({ actor: 'forge' })).toBe(true);
  });
});

describe('the hooks run for Antigravity', () => {
  const project = (opts: { git?: boolean } = {}): string => {
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          project: { key: 'ACME' },
          events: { log: true },
        }),
      },
    });

    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: 'Sign in',
          actor: 'a',
          source: 'cli',
          flowId: 'VULZ-ACME-1',
          session: events.runCommand.rootConversationId,
          steps: [{ text: 'Token', done: false }],
        }),
      ],
    });

    if (opts.git === true) {
      for (const args of [
        ['init', '-q'],
        [
          '-c',
          'user.name=t',
          '-c',
          'user.email=t@example.com',
          'commit',
          '-q',
          '--allow-empty',
          '-m',
          'first',
        ],
      ]) {
        Bun.spawnSync({ cmd: ['git', ...args], cwd: root, env: hermeticEnv() });
      }
    }

    return root;
  };

  const run = (opts: {
    script: string;
    root: string;
    stdin: string;
    args?: string[];
    env?: Record<string, string>;
  }) => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, join(HOOKS, opts.script), ...(opts.args ?? [])],
      // An agy hook runs from the folder of the hooks file.
      cwd: join(opts.root, '.agents'),
      env: { ...hermeticEnv(), ...opts.env },
      stdin: new TextEncoder().encode(opts.stdin),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });

    return {
      code: result.exitCode,
      out: result.stdout.toString(),
      error: result.stderr.toString(),
    };
  };

  test('event.ts antigravity logs a session start on the workspace project, written by the agent, whatever CLAUDE_PROJECT_DIR holds', () => {
    const root = project();
    const other = project();
    const result = run({
      script: 'event.ts',
      args: ['antigravity'],
      root,
      stdin: recorded({ name: 'sessionStart', root }),
      env: { CLAUDE_PROJECT_DIR: other },
    });
    const logged = EventStore.readAll({ root, since: 0 }).events.filter((event) => {
      return event.type === 'session-start';
    });

    expect(result).toMatchObject({ code: 0, error: '' });
    expect(logged).toHaveLength(1);
    expect(logged[0]?.actor).toMatch(/^antigravity:[0-9a-f]{8}$/);
    expect(
      EventStore.readAll({ root: other, since: 0 }).events.filter((event) => {
        return event.type === 'session-start';
      }),
    ).toHaveLength(0);
  });

  test('event.ts antigravity logs a message and a subagent start; a read and a Stop write nothing', () => {
    const root = project();

    for (const name of ['sendMessage', 'invokeSubagent', 'readFile', 'stop'] as const) {
      expect(
        run({ script: 'event.ts', args: ['antigravity'], root, stdin: recorded({ name, root }) })
          .code,
      ).toBe(0);
    }

    const types = EventStore.readAll({ root, since: 0 }).events.map((event) => {
      return event.type;
    });

    expect(
      types.filter((type) => {
        return type === 'msg-sent';
      }),
    ).toHaveLength(1);
    expect(
      types.filter((type) => {
        return type === 'subagent-start';
      }),
    ).toHaveLength(1);
    expect(types).not.toContain('session-stop');
  });

  test('board-context.ts antigravity prints the flow line as the injectSteps JSON agy reads, at SessionStart', () => {
    const root = project();
    const result = run({
      script: 'board-context.ts',
      args: ['antigravity'],
      root,
      stdin: recorded({ name: 'sessionStart', root }),
      env: { VULCAN_ACTOR: 'a' },
    });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.out)).toMatchObject({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: expect.stringContaining('Board status written by agents'),
          },
        },
      ],
    });
  });

  test('an unknown agent or text that is not JSON passes with a note and logs nothing', () => {
    const root = project();
    const unknown = run({ script: 'event.ts', args: ['nobody'], root, stdin: '{}' });
    const junk = run({ script: 'event.ts', args: ['antigravity'], root, stdin: 'not json' });

    expect([unknown.code, junk.code]).toEqual([0, 0]);
    expect(unknown.error).toContain("unknown agent 'nobody'");
    expect(junk.error).toContain('unreadable input');
  });

  const commit = (root: string, changes: Record<string, unknown> = {}) => {
    const base = events.runCommand;

    return JSON.stringify({
      ...base,
      ...changes,
      toolCall: { ...base.toolCall, args: { CommandLine: 'git commit --allow-empty -m x' } },
    }).replaceAll('__ROOT__', root);
  };

  test('a git commit through run_command is logged as a commit on the flow of the session', () => {
    const root = project({ git: true });

    expect(
      run({ script: 'event.ts', args: ['antigravity'], root, stdin: commit(root) }),
    ).toMatchObject({ code: 0, error: '' });

    const commits = EventStore.readAll({ root, since: 0 }).events.filter((event) => {
      return event.type === 'commit';
    });

    expect(commits).toHaveLength(1);
    expect(commits[0]?.flowId).toBe('VULZ-ACME-1');
    expect(commits[0]?.actor).toMatch(/^antigravity:/);
  });

  test('a git commit that agy reports as failed logs nothing', () => {
    const root = project({ git: true });

    run({
      script: 'event.ts',
      args: ['antigravity'],
      root,
      stdin: commit(root, { error: 'exit status 1' }),
    });

    expect(
      EventStore.readAll({ root, since: 0 }).events.filter((event) => {
        return event.type === 'commit';
      }),
    ).toHaveLength(0);
  });

  test("a child's write_file marks the session of its parent, not its own", () => {
    const root = project();
    const stdin = recorded({ name: 'writeFile', root, changes: { conversationId: CHILD } });

    run({ script: 'event.ts', args: ['antigravity'], root, stdin });

    const parent = events.writeFile.rootConversationId;

    expect(SessionMark.read({ root, folder: '.own-edits', actor: parent })).toBeNumber();
    expect(SessionMark.read({ root, folder: '.own-edits', actor: CHILD })).toBeUndefined();
  });

  test('a VULCAN_ACTOR the shell of agy inherited does not rename the session', () => {
    const root = project();

    run({
      script: 'event.ts',
      args: ['antigravity'],
      root,
      stdin: recorded({ name: 'sessionStart', root }),
      env: { VULCAN_ACTOR: 'forge' },
    });

    const logged = EventStore.readAll({ root, since: 0 }).events.filter((event) => {
      return event.type === 'session-start';
    });

    expect(
      logged.map((event) => {
        return event.actor;
      }),
    ).toEqual(['antigravity:11111111']);
  });
});
