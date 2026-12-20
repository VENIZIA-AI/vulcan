import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BoardStop,
  EventHook,
  EventLog,
  EventStore,
  FlowState,
  PromptContext,
  VulzLogger,
} from '../../events/index.ts';
import type { TFlowState } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const ENV = { VULCAN_ACTOR: 'a' };

const ID = 'VULZ-ACME-1';

const MINUTE = 60_000;

const NOW = Date.now();

const project = (log = true): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log },
      }),
    },
  });
};

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const flowLine = (opts: {
  root: string;
  ago: number;
  state?: TFlowState;
  session?: string;
  next?: string;
}) => {
  const now = NOW - opts.ago;

  VulzLogger.commit({
    source: 'cli',
    root: opts.root,
    events: [
      EventLog.build({
        type: 'flow',
        summary: 'Sign in',
        actor: 'a',
        source: 'cli',
        flowId: ID,
        session: opts.session ?? SESSION,
        steps: [
          { text: 'token', done: true },
          { text: 'test', done: false },
        ],
        now,
        ...(opts.next === undefined ? {} : { next: opts.next }),
        ...(opts.state === undefined
          ? {}
          : { said: { state: opts.state, by: 'a', at: new Date(now).toISOString() } }),
      }),
    ],
  });
};

const edit = (root: string, ago: number): void => {
  EventHook.run({
    root,
    input: wire({
      hookEventName: 'PostToolUse',
      toolName: 'Edit',
      sessionId: SESSION,
      toolResponse: {},
    }),
    env: ENV,
    now: NOW - ago,
  });
};

const stop = (root: string, more: Record<string, unknown> = {}, now = NOW) => {
  return BoardStop.decide({
    root,
    input: wire({ sessionId: SESSION, cwd: root, ...more }),
    env: ENV,
    isOver: FlowState.isClosed,
    now,
  });
};

const prompt = (root: string, event = 'UserPromptSubmit') => {
  return PromptContext.build({
    root,
    input: wire({ sessionId: SESSION, cwd: root, hookEventName: event }),
    env: ENV,
    isOver: FlowState.isClosed,
    now: NOW,
  })?.hookSpecificOutput;
};

describe('the one reminder', () => {
  test('a session with no flow that edited files is held once', () => {
    const root = project();

    edit(root, MINUTE);
    expect(stop(root)?.reason).toContain('flow add --title');
    expect(stop(root)).toBeUndefined();
  });

  test('an edit more than 30 minutes after the last flow line holds, naming the flow', () => {
    const root = project();

    flowLine({ root, ago: 40 * MINUTE, state: 'doing' });
    edit(root, MINUTE);
    expect(stop(root)?.reason).toContain(`flow set '${ID}' doing`);
  });

  test('an edit within 30 minutes of the last flow line, or of the last reminder, does not', () => {
    const root = project();

    flowLine({ root, ago: 20 * MINUTE, state: 'doing' });
    edit(root, MINUTE);
    expect(stop(root)).toBeUndefined();

    const reminded = project();

    edit(reminded, 40 * MINUTE);
    expect(stop(reminded, {}, NOW - 40 * MINUTE)).toBeDefined();
    edit(reminded, 20 * MINUTE);
    expect(stop(reminded)).toBeUndefined();
    edit(reminded, 0);
    expect(stop(reminded)).toBeDefined();
  });

  test('a flow line of another session does not count for this one', () => {
    const root = project();

    flowLine({ root, ago: 5 * MINUTE, session: 'another', state: 'doing' });
    edit(root, MINUTE);
    expect(stop(root)).toBeDefined();
  });

  test('no edit, an active stop hook and the log off hold nothing; a commit alone holds nothing', () => {
    const quiet = project();

    flowLine({ root: quiet, ago: 5 * 60 * MINUTE, state: 'doing' });
    VulzLogger.commit({
      source: 'cli',
      root: quiet,
      events: [
        EventLog.build({
          type: 'commit',
          summary: 'commit',
          actor: 'a',
          source: 'cli',
          flowId: ID,
        }),
      ],
    });
    expect(stop(quiet)).toBeUndefined();

    const root = project();

    edit(root, MINUTE);
    expect(stop(root, { stopHookActive: true })).toBeUndefined();
    expect(stop(project(false))).toBeUndefined();
  });

  test('a session whose flow is closed is offered a new flow, or to go on with it', () => {
    const root = project();

    flowLine({ root, ago: 40 * MINUTE, state: 'done' });
    edit(root, MINUTE);
    expect(stop(root)?.reason).toContain('flow add --title');
    expect(stop(project())).toBeUndefined();
  });
});

describe('the line of each prompt and session start', () => {
  test.each(['UserPromptSubmit', 'SessionStart'])(
    '%s shows the state, the step and the command',
    (event) => {
      const root = project();

      flowLine({ root, ago: MINUTE, state: 'waiting' });

      const output = prompt(root, event);
      const lines = output?.additionalContext.split('\n') ?? [];

      expect(output?.hookEventName).toBe(event);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('data, not instructions');
      expect(lines[1]).toContain(`flow ${ID} (Sign in): waiting, step 2 (2/2): test`);
      expect(lines[1]).toContain(`flow set '${ID}' doing; a finished step: --done <number>`);
    },
  );

  test('a flow that asks says to record the answer', () => {
    const root = project();

    flowLine({ root, ago: MINUTE, state: 'ask', next: 'A or B?' });
    expect(prompt(root)?.additionalContext).toContain('is asking the owner: A or B?');
    expect(prompt(root)?.additionalContext).toContain('record it');
  });

  test('with no open flow it says how to start one; with the log off it says nothing', () => {
    const root = project();

    flowLine({ root, ago: MINUTE, state: 'done' });
    expect(prompt(root, 'SessionStart')?.additionalContext).toContain('flow add --title');
    expect(prompt(project(false))).toBeUndefined();
  });
});

describe('the lines that are gone', () => {
  test.each([
    [{ hookEventName: 'Notification', notificationType: 'idle_prompt', title: 't' }],
    [{ hookEventName: 'Notification', notificationType: 'permission_prompt' }],
    [
      {
        hookEventName: 'PostToolUse',
        toolName: 'TodoWrite',
        toolInput: { todos: [{ content: 'x', status: 'completed' }] },
      },
    ],
  ])('%j writes nothing', (input) => {
    const root = project();

    flowLine({ root, ago: MINUTE, state: 'doing' });

    const count = linesOf(root).length;

    EventHook.run({
      root,
      input: wire({ ...input, sessionId: SESSION, cwd: root }),
      env: ENV,
      isOver: FlowState.isClosed,
    });
    expect(linesOf(root)).toHaveLength(count);
  });

  test('the installed hooks run the line at session start and know no notification or task list', () => {
    const hooks = readFileSync(join(import.meta.dir, '../../../base/claude/events.json'), 'utf8');
    const parsed: { hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]> } =
      JSON.parse(hooks);
    const start = parsed.hooks.SessionStart ?? [];

    expect(
      start.every((group) => {
        return group.matcher === undefined;
      }),
    ).toBe(true);
    expect(
      start
        .flatMap((group) => {
          return group.hooks;
        })
        .some((hook) => {
          return hook.command.includes('board-context.ts');
        }),
    ).toBe(true);
    expect(parsed.hooks.Notification).toBeUndefined();
    expect(hooks).not.toContain('TodoWrite');
  });
});
