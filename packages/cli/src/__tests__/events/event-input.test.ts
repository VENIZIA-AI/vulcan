import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EventHook, EventLog, EventStore, VulzLogger } from '../../events/index.ts';
import { EventInput } from '../../events/event-input/index.ts';
import events from '../fixtures/antigravity-events-1.5.25.json';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { WireRecord } from '../../events/event-input/wire.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE = join(import.meta.dir, '../../..');
const HOOKS = join(PACKAGE, 'base', 'hooks');
const ROOT = '/work/project';

/** A payload agy 1.5.25 sent, recorded and sanitized (`__ROOT__` is the project); `changes` overrides top-level fields. */
const recorded = (opts: {
  name: keyof typeof events;
  root?: string;
  changes?: Record<string, unknown>;
}): string =>
  JSON.stringify({
    ...JSON.parse(JSON.stringify(events[opts.name]).replaceAll('__ROOT__', opts.root ?? ROOT)),
    ...opts.changes,
  });

const parse = (opts: { name: keyof typeof events; changes?: Record<string, unknown> }) =>
  EventInput.parse({
    agent: 'antigravity',
    text: recorded(opts),
    hookCwd: join(ROOT, '.agents'),
  });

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
        cwd: ROOT,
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
    expect(parsed?.input?.tool_response).toBeUndefined();

    if (input !== undefined) {
      expect(parsed?.input?.tool_input).toMatchObject(input);
    }
  });

  test('send_message is a message to its recipient, and EventHook logs it as msg-sent', () => {
    const parsed = parse({ name: 'sendMessage' });

    expect(parsed?.input).toMatchObject(
      WireRecord.of({
        toolName: 'SendMessage',
        toolInput: { message: 'a message body', to: events.sendMessage.toolCall.args.Recipient },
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
        agentId: '8d3475ad',
      }),
    );
    expect(EventHook.map({ input: parsed?.input })).toMatchObject({
      type: 'subagent-start',
      summary: 'File Writer 8d3475ad',
    });
  });

  test('a read, a Stop and an event agy fires that is not logged have nothing to log, and are readable', () => {
    expect(parse({ name: 'readFile' })?.input).toBeUndefined();
    expect(parse({ name: 'stop' })?.input).toBeUndefined();
    expect(parse({ name: 'stop' })?.root).toBe(ROOT);
  });

  test('a call agy reports as failed carries the failure the way EventHook reads it', () => {
    const parsed = parse({ name: 'runCommand', changes: { error: 'exit status 1' } });

    expect(parsed?.input?.tool_response).toEqual(WireRecord.of({ isError: true }));
  });

  test("a child's event belongs to its parent's session and is written by the child", () => {
    const child = '8d3475ad-4b54-4841-87ff-9b8e0990aeb0';
    const parsed = parse({ name: 'writeFile', changes: { conversationId: child } });

    expect(parsed?.input?.session_id).toBe(events.writeFile.rootConversationId);
    expect(parsed?.actor).toBe('antigravity:8d3475ad');
  });

  test('a Cwd the call names is where it ran; with no workspace the project is the folder above the hooks file', () => {
    const run = parse({ name: 'runCommand', changes: { workspacePaths: [] } });

    expect(run?.root).toBe(ROOT);
    expect(run?.input?.cwd).toBe(ROOT);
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

  test('Claude Code gets the JSON block; Antigravity gets the text', () => {
    expect(EventInput.render({ agent: 'claude', block })).toBe(JSON.stringify(block));
    expect(EventInput.render({ agent: 'antigravity', block })).toBe('a line');
  });
});

describe('the hooks run for Antigravity', () => {
  const project = (): string => {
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
          session: 'x',
          steps: [{ text: 'Token', done: false }],
        }),
      ],
    });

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
    const logged = EventStore.readAll({ root, since: 0 }).events.filter(
      (event) => event.type === 'session-start',
    );

    expect(result).toMatchObject({ code: 0, error: '' });
    expect(logged).toHaveLength(1);
    expect(logged[0]?.actor).toMatch(/^antigravity:[0-9a-f]{8}$/);
    expect(
      EventStore.readAll({ root: other, since: 0 }).events.filter(
        (event) => event.type === 'session-start',
      ),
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

    const types = EventStore.readAll({ root, since: 0 }).events.map((event) => event.type);

    expect(types.filter((type) => type === 'msg-sent')).toHaveLength(1);
    expect(types.filter((type) => type === 'subagent-start')).toHaveLength(1);
    expect(types).not.toContain('session-stop');
  });

  test('board-context.ts antigravity prints the flow line as plain text at SessionStart', () => {
    const root = project();
    const result = run({
      script: 'board-context.ts',
      args: ['antigravity'],
      root,
      stdin: recorded({ name: 'sessionStart', root }),
      env: { VULCAN_ACTOR: 'a' },
    });

    expect(result.code).toBe(0);
    expect(result.out).toContain('Board status written by agents');
    expect(result.out.trim().startsWith('{')).toBe(false);
  });

  test('an unknown agent or text that is not JSON passes with a note and logs nothing', () => {
    const root = project();
    const unknown = run({ script: 'event.ts', args: ['nobody'], root, stdin: '{}' });
    const junk = run({ script: 'event.ts', args: ['antigravity'], root, stdin: 'not json' });

    expect([unknown.code, junk.code]).toEqual([0, 0]);
    expect(unknown.error).toContain("unknown agent 'nobody'");
    expect(junk.error).toContain('unreadable input');
  });
});
