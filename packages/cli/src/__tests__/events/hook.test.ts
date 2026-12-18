import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { EventHook, EventLog, EventStore, VulzLogger } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { RulesLookups } from '../../rules/common/index.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const SCRIPT = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'event.ts');
const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const project = (opts: { events?: object; files?: Record<string, string> }): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        ...(opts.events === undefined ? {} : { events: opts.events }),
      }),
      ...opts.files,
    },
  });
};

const eventsOf = (opts: { root: string }) => {
  return EventStore.readAll({ root: opts.root }).events;
};

describe('EventHook.run: who a message went to', () => {
  const sentTo = (to: string): string | undefined => {
    const root = project({
      events: { log: true },
      files: {
        'config/sessions/19801.json': JSON.stringify({
          sessionId: 'x',
          name: 'veni-forge',
          pid: 19801,
        }),
      },
    });

    return EventHook.run({
      root,
      input: wire({
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        toolInput: { to, summary: 'done', message: 'm' },
        toolResponse: { success: true },
        sessionId: SESSION,
        cwd: root,
      }),
      env: { CLAUDE_CONFIG_DIR: join(root, 'config'), VULCAN_ACTOR: 'pnt-vulcan-1' },
    })?.ref;
  };

  test('a socket address is logged as the name of the session it reaches', () => {
    expect(sentTo('uds:/run/user/1000/cc-socks/19801.sock')).toBe('to:veni-forge');
  });

  test('with no such session the address keeps its scheme and last part', () => {
    expect(sentTo('uds:/run/user/1000/cc-socks/404.sock')).toBe('to:uds:404.sock');
  });
});

describe('EventHook.map', () => {
  const map = (input: unknown) => {
    return EventHook.map({ input: wire(input) });
  };

  test('SessionStart: the source and the model', () => {
    expect(
      map({ hookEventName: 'SessionStart', source: 'resume', model: 'claude-sonnet-5-5' }),
    ).toEqual({
      type: 'session-start',
      summary: 'resume claude-sonnet-5-5',
      model: 'claude-sonnet-5-5',
    });
    expect(map({ hookEventName: 'SessionStart' })).toEqual({ type: 'session-start', summary: '' });
  });

  test('a turn that ends is not an event, whatever the reply', () => {
    expect(
      map({ hookEventName: 'Stop', stopHookActive: false, lastAssistantMessage: 'SECRET REPLY' }),
    ).toBeUndefined();
    expect(map({ hookEventName: 'Stop', stopHookActive: true })).toBeUndefined();
  });

  test('SubagentStart: the agent type and id only', () => {
    expect(
      map({
        hookEventName: 'SubagentStart',
        agentType: 'Explore',
        agentId: 'a1-b2',
        prompt: 'SECRET',
      }),
    ).toEqual({ type: 'subagent-start', summary: 'Explore a1-b2' });
  });

  test('SubagentStop: the agent type and id, never the reply', () => {
    expect(
      map({
        hookEventName: 'SubagentStop',
        agentType: 'Explore',
        agentId: 'a1-b2',
        lastAssistantMessage: 'SECRET REPLY',
      }),
    ).toEqual({ type: 'subagent-stop', summary: 'Explore a1-b2' });
  });

  test('Notification: not an event, whatever its type, title or message', () => {
    for (const type of ['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'auth_success']) {
      expect(
        map({
          hookEventName: 'Notification',
          notificationType: type,
          title: 'Claude needs you',
          message: 'rm -rf /',
        }),
      ).toBeUndefined();
    }

    expect(map({ hookEventName: 'Notification' })).toBeUndefined();
  });

  test('PostToolUse SendMessage: the recipient in ref, the sender label as the summary, the message body unread', () => {
    const mapped = map({
      hookEventName: 'PostToolUse',
      toolName: 'SendMessage',
      toolInput: {
        to: 'veni-forge',
        summary: 'design note for the event log',
        message: 'Flow: F-9 BODY TEXT',
      },
      toolResponse: { success: true },
    });

    expect(mapped).toMatchObject({
      type: 'msg-sent',
      summary: 'design note for the event log',
      ref: 'to:veni-forge',
      flowText: 'Flow: F-9 BODY TEXT',
    });
  });

  test('without a label the summary is a fixed text: nothing of the message, its first line included, is stored', () => {
    const mapped = map({
      hookEventName: 'PostToolUse',
      toolName: 'SendMessage',
      toolInput: {
        to: 'x',
        message: 'Edit /home/me/secret-project/packages/api/src/auth.ts now\nsecond line',
      },
    });

    expect(mapped?.summary).toBe('message sent');
    expect(JSON.stringify({ ...mapped, flowText: undefined })).not.toContain('secret-project');
  });

  test('a recipient that is an address keeps its scheme and the last part, not the folders of the machine', () => {
    const refOf = (to: string) => {
      return map({
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        toolInput: { to, summary: 's', message: 'm' },
      })?.ref;
    };

    expect(refOf('veni-forge')).toBe('to:veni-forge');
    expect(refOf('worker [3fa9c1]')).toBe('to:worker [3fa9c1]');
    expect(refOf('uds:/run/user/1000/cc-socks/3326301.sock')).toBe('to:uds:3326301.sock');
    expect(refOf('bridge:/home/me/.cache/bridge/abc/def')).toBe('to:bridge:def');
    expect(refOf('/home/me/peer.sock')).toBe('to:peer.sock');
    expect(refOf('uds:C:\\Users\\me\\peer.sock')).toBe('to:uds:peer.sock');
    expect(refOf('uds:/run/x/')).toBe('to:uds:x');
  });

  test('PostToolUse of any other tool than SendMessage is not an event: nothing of the tool, its input or its result is read', () => {
    expect(
      map({
        hookEventName: 'PostToolUse',
        toolName: 'Bash',
        toolInput: { command: 'cat /home/me/SECRET-PROJECT/.env' },
        toolResponse: { stdout: 'TOKEN-IN-OUTPUT' },
      }),
    ).toBeUndefined();
  });

  test('a failed send and malformed payloads are not logged', () => {
    expect(
      map({
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        toolInput: { to: 'x', message: 'm' },
        toolResponse: { success: false },
      }),
    ).toBeUndefined();
    expect(map({ hookEventName: 'PostToolUse', toolName: 'SendMessage' })).toBeUndefined();
    expect(map({ hookEventName: 'PreToolUse' })).toBeUndefined();
    expect(map(null)).toBeUndefined();
    expect(map('Stop')).toBeUndefined();
    expect(map([])).toBeUndefined();
  });
});

describe('EventHook.run: what is no longer logged', () => {
  const env = { VULCAN_ACTOR: 'pnt-vulcan-1' };

  test('a turn that ends and a tool that is used write no line, no stamp and no folder, with the log on', () => {
    const root = project({ events: { log: true } });

    const hookInputs = [
      wire({ hookEventName: 'Stop', sessionId: SESSION }),
      wire({ hookEventName: 'PostToolUse', toolName: 'Bash', sessionId: SESSION }),
      wire({ hookEventName: 'PostToolUse', toolName: 'Read', sessionId: SESSION }),
    ];

    for (const input of hookInputs) {
      expect(
        EventHook.run({ root, input, env, now: Date.parse('2026-11-03T09:00:00Z') }),
      ).toBeUndefined();
    }

    expect(EventStore.exists({ root })).toBe(false);
    expect(existsSync(join(root, '.agents/local/events'))).toBe(false);
  });

  test('a SendMessage is still a msg-sent line', () => {
    const root = project({ events: { log: true } });
    const sent = EventHook.run({
      root,
      input: wire({
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        sessionId: SESSION,
        toolInput: { to: 'x', summary: 'hi', message: 'm' },
      }),
      env,
      now: Date.parse('2026-11-03T09:00:05Z'),
    });

    expect(sent).toMatchObject({ type: 'msg-sent' });
  });
});

describe('EventHook.run', () => {
  const env = { VULCAN_ACTOR: 'pnt-vulcan-1' };

  test('log off or manifest missing: nothing is written, nowhere', () => {
    const projectRoots = [
      project({}),
      project({ events: { log: false } }),
      createProject({ files: {} }),
    ];

    for (const root of projectRoots) {
      expect(
        EventHook.run({
          root,
          input: wire({ hookEventName: 'SessionStart', source: 'startup' }),
          env,
        }),
      ).toBeUndefined();
      expect(EventStore.exists({ root })).toBe(false);
      expect(existsSync(join(root, '.agents/local/events'))).toBe(false);
    }
  });

  test('log on: one line in the project folder, with the actor, source and the branch flow', () => {
    const root = project({
      events: { log: true },
      files: { '.git/HEAD': 'ref: refs/heads/feature/F-33-events\n' },
    });
    const written = EventHook.run({
      root,
      input: wire({
        hookEventName: 'SessionStart',
        source: 'startup',
        model: 'm',
        sessionId: SESSION,
        cwd: root,
      }),
      env,
      now: Date.parse('2026-11-03T09:30:00Z'),
    });
    const [event] = eventsOf({ root });

    expect(written).toEqual(event);
    expect(event).toMatchObject({
      type: 'session-start',
      actor: 'pnt-vulcan-1',
      flowId: 'VULZ-ACME-33',
      summary: 'startup m',
      source: 'claude-hook',
    });
  });

  test('the flow of a message wins over the branch', () => {
    const root = project({
      events: { log: true },
      files: { '.git/HEAD': 'ref: refs/heads/feature/F-33-events\n' },
    });

    EventHook.run({
      root,
      input: wire({
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        toolInput: { to: 'veni-forge', summary: 'done', message: 'Flow: F-40 status' },
        cwd: root,
      }),
      env,
    });

    expect(eventsOf({ root })[0]).toMatchObject({
      type: 'msg-sent',
      flowId: 'VULZ-ACME-40',
      ref: 'to:veni-forge',
    });
  });

  test('nothing of a body, a reply, a command or a path reaches the file', () => {
    const root = project({ events: { log: true } });
    const secrets = [
      'TOP-SECRET-BODY',
      'SECRET-REPLY',
      'SECRET-COMMAND',
      '/etc/shadow-path',
      'SECRET-RESPONSE',
    ];
    const inputs = [
      {
        hookEventName: 'SessionStart',
        lastAssistantMessage: secrets[1],
        transcriptPath: secrets[3],
        cwd: root,
      },
      {
        hookEventName: 'SubagentStop',
        agentType: 'x',
        agentId: 'y',
        lastAssistantMessage: secrets[1],
        agentTranscriptPath: secrets[3],
      },
      {
        hookEventName: 'Notification',
        notificationType: 'permission_prompt',
        title: 'needs you',
        message: secrets[2],
      },
      {
        hookEventName: 'PostToolUse',
        toolName: 'SendMessage',
        toolInput: {
          to: 'uds:/run/user/1000/secret-dir/peer.sock',
          message: `Flow: F-1 ${secrets[0]} /home/me/private/file.ts`,
        },
        toolResponse: { success: true, detail: secrets[4] },
        transcriptPath: secrets[3],
      },
    ];

    for (const input of inputs) {
      EventHook.run({ root, input: wire(input), env });
    }

    using db = new Database(EventStore.fileOf({ root }), { readonly: true });

    const lines = db
      .query<{ line: string }, []>('SELECT line FROM event ORDER BY seq')
      .all()
      .map((row) => {
        return row.line;
      });
    const text = lines.join('\n');

    expect(lines).toHaveLength(3);

    for (const secret of [...secrets, '/home/me/private', 'secret-dir', '/run/user']) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('the hook script', () => {
  const run = (opts: { root: string; input: string; env?: Record<string, string> }) => {
    return SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, SCRIPT],
      cwd: opts.root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, VULCAN_ACTOR: 'a-1', ...opts.env },
      stdin: new TextEncoder().encode(opts.input),
      stdout: 'pipe',
      stderr: 'pipe',
    });
  };

  test('writes the line from stdin, prints nothing, exits 0', () => {
    const root = project({ events: { log: true } });
    const result = run({
      root,
      input: JSON.stringify(wire({ hookEventName: 'SessionStart', sessionId: SESSION, cwd: root })),
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
    expect(eventsOf({ root })).toHaveLength(1);
  });

  test('fails open: unreadable input, a log it cannot write and VULCAN_GUARDS=off all exit 0', () => {
    const root = project({ events: { log: true } });
    const garbage = run({ root, input: 'SECRET { not json' });

    expect(garbage.exitCode).toBe(0);
    expect(garbage.stderr.toString()).toContain('unreadable input');
    expect(garbage.stderr.toString()).not.toContain('SECRET');

    const blocked = project({ events: { log: true } });

    mkdirSync(join(blocked, '.agents/local/vulz.db'), { recursive: true });
    const unwritable = run({
      root: blocked,
      input: JSON.stringify(wire({ hookEventName: 'SessionStart' })),
    });

    expect(unwritable.exitCode).toBe(0);
    expect(unwritable.stderr.toString()).toContain('the event hook failed');

    const off = run({
      root,
      input: JSON.stringify(wire({ hookEventName: 'SessionStart' })),
      env: { VULCAN_GUARDS: 'off' },
    });

    expect(off.exitCode).toBe(0);
    expect(eventsOf({ root })).toHaveLength(0);
  });

  test('a rules lookup in a Bash call logs one rules-read line; the command is nowhere in the log', () => {
    const root = project({ events: { log: true } });
    const child = run({
      root,
      input: JSON.stringify(
        wire({
          hookEventName: 'PostToolUse',
          toolName: 'Bash',
          sessionId: SESSION,
          cwd: root,
          toolInput: {
            command: 'bun node_modules/.bin/vulcan rules get V-C06-001 # SECRET-COMMAND',
          },
        }),
      ),
    });
    const events = eventsOf({ root });

    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toBe('');
    expect(
      events.map((event) => {
        return [event.type, event.summary];
      }),
    ).toEqual([['rules-read', 'get']]);
    expect(JSON.stringify(events)).not.toContain('SECRET-COMMAND');
  });

  test('a search with --get logs search-get; a search without it and git status log nothing', () => {
    const root = project({ events: { log: true } });

    const bash = (command: string) => {
      return JSON.stringify(
        wire({
          hookEventName: 'PostToolUse',
          toolName: 'Bash',
          sessionId: SESSION,
          cwd: root,
          toolInput: { command },
        }),
      );
    };

    run({ root, input: bash('bun node_modules/.bin/vulcan rules search "x" --get 3') });

    const before = eventsOf({ root }).length;

    run({ root, input: bash('bun node_modules/.bin/vulcan rules search "x"') });
    run({ root, input: bash('git status') });

    expect(
      eventsOf({ root }).map((event) => {
        return event.summary;
      }),
    ).toEqual(['search-get']);
    expect(eventsOf({ root })).toHaveLength(before);
  });

  test('is fast: the median of 20 runs stays far under a second even on a slow runner', () => {
    const root = project({ events: { log: true } });
    const input = JSON.stringify(
      wire({ hookEventName: 'SessionStart', sessionId: SESSION, cwd: root }),
    );
    const times: number[] = [];

    for (let index = 0; index < 20; index++) {
      const started = performance.now();

      run({ root, input });
      times.push(performance.now() - started);
    }

    times.sort((left, right) => {
      return left - right;
    });

    // The target is 50 ms on a developer machine; the number is printed so a slow run can be read, not guessed.
    console.log(`event hook median ${times[10].toFixed(1)} ms, p95 ${times[18].toFixed(1)} ms`);
    expect(times[10]).toBeLessThan(500);
  });
});

describe('EventHook.run: the notification type is kept, so a title does not hide where the line came from', () => {
  test('the hook writes none; an old needs-owner line keeps its notification type, one written by hand carries none', () => {
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          project: { key: 'ACME' },
          events: { log: true },
        }),
      },
    });
    const written = EventHook.run({
      root,
      input: wire({
        hookEventName: 'Notification',
        notificationType: 'permission_prompt',
        title: 'Claude needs your permission to use Bash',
        sessionId: 's1',
      }),
      env: { VULCAN_ACTOR: 'pnt-vulcan-1' },
    });

    expect(written).toBeUndefined();
    expect(eventsOf({ root })).toHaveLength(0);

    VulzLogger.commit({
      source: 'claude-hook',
      root,
      events: [
        EventLog.build({
          type: 'needs-owner',
          summary: 'Claude needs your permission to use Bash',
          actor: 'pnt-vulcan-1',
          source: 'claude-hook',
          notification: 'permission_prompt',
        }),
      ],
    });

    expect(eventsOf({ root })[0]).toMatchObject({
      type: 'needs-owner',
      summary: 'Claude needs your permission to use Bash',
      notification: 'permission_prompt',
      source: 'claude-hook',
    });
    expect(
      EventLog.build({ type: 'needs-owner', summary: 'Which way?', actor: 'a', source: 'cli' }),
    ).not.toHaveProperty('notification');
  });

  test('the field is a short enum: a value that is not a prompt type is not written and is dropped on read', () => {
    const built = EventLog.build({
      type: 'needs-owner',
      summary: 'x',
      actor: 'a',
      source: 'claude-hook',
      notification: 'rm -rf /',
    });

    expect(built).not.toHaveProperty('notification');
    expect(
      EventLog.parse({
        line: JSON.stringify({
          ...EventLog.build({ type: 'needs-owner', summary: 'x', actor: 'a', source: 'cli' }),
          notification: 'rm -rf /',
        }),
      }),
    ).not.toHaveProperty('notification');
    expect(
      EventLog.parse({ line: JSON.stringify({ ...built, notification: 'idle_prompt' }) })
        ?.notification,
    ).toBe('idle_prompt');
    expect(EventLog.parse({ line: JSON.stringify({ ...built, notification: 7 }) })).toBeUndefined();
  });
});

describe('EventHook.run: a shell call that reads the rules', () => {
  const env = { VULCAN_ACTOR: 'pnt-vulcan-1' };

  const bash = (opts: { root: string; result?: Record<string, unknown> }) => {
    return wire({
      hookEventName: 'PostToolUse',
      toolName: 'Bash',
      sessionId: SESSION,
      cwd: opts.root,
      toolInput: { command: 'bun node_modules/.bin/vulcan rules get V-C06-001 # SECRET-COMMAND' },
      ...(opts.result === undefined ? {} : { toolResponse: opts.result }),
    });
  };

  test('a get logs one rules-read line whose summary is get, the command nowhere in the log', () => {
    const root = project({ events: { log: true } });
    const written = EventHook.run({
      root,
      input: bash({ root }),
      env,
      lookup: RulesLookups.GET,
      now: Date.parse('2026-11-03T09:00:00Z'),
    });
    const events = eventsOf({ root });

    expect(written).toEqual(events[0]);
    expect(events[0]).toMatchObject({
      type: 'rules-read',
      summary: 'get',
      actor: 'pnt-vulcan-1',
      source: 'claude-hook',
    });
    expect(JSON.stringify(events)).not.toContain('SECRET-COMMAND');
  });

  test('a lookup chained with a pull request logs both lines, and the call is the pull request', () => {
    const root = project({ events: { log: true } });
    const written = EventHook.run({
      root,
      input: bash({ root }),
      env,
      lookup: RulesLookups.GET,
      activity: 'pr-open',
      isOver: () => {
        return false;
      },
    });

    expect(
      eventsOf({ root }).map((entry) => {
        return entry.type;
      }),
    ).toEqual(['rules-read', 'pr']);
    expect(written).toMatchObject({ type: 'pr' });
  });

  test('a session with no name is no count: no line', () => {
    const root = project({ events: { log: true } });

    expect(
      EventHook.run({
        root,
        input: wire({ hookEventName: 'PostToolUse', toolName: 'Bash', cwd: root, toolInput: {} }),
        env: {},
        lookup: RulesLookups.GET,
      }),
    ).toBeUndefined();
  });

  test('a search with --get logs its summary as search-get', () => {
    const root = project({ events: { log: true } });
    const written = EventHook.run({
      root,
      input: bash({ root }),
      env,
      lookup: RulesLookups.SEARCH_GET,
    });

    expect(written).toMatchObject({ type: 'rules-read', summary: 'search-get' });
  });

  test('a failed or interrupted call read nothing: no line', () => {
    const root = project({ events: { log: true } });

    for (const result of [{ exitCode: 1 }, { interrupted: true }]) {
      expect(
        EventHook.run({ root, input: bash({ root, result }), env, lookup: RulesLookups.GET }),
      ).toBeUndefined();
    }

    expect(EventStore.exists({ root })).toBe(false);
  });

  test('log off: no line and no store', () => {
    const root = project({});

    expect(
      EventHook.run({ root, input: bash({ root }), env, lookup: RulesLookups.GET }),
    ).toBeUndefined();
    expect(EventStore.exists({ root })).toBe(false);
  });
});
