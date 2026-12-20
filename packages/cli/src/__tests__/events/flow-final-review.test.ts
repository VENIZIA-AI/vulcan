import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import {
  BoardStop,
  EventConstants,
  EventLog,
  EventStore,
  FlowOrder,
  FlowState,
  PromptContext,
  VulzLogger,
} from '../../events/index.ts';
import type { IEvent, TFlowState } from '../../events/index.ts';
import { SessionMark } from '../../events/session-mark.ts';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { statedFlows } from '../helpers/stated-flows.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const DAY = 24 * 60 * 60 * 1000;

const NOW = Date.now();

const A = 'VULZ-ACME-1';

const B = 'VULZ-ACME-2';

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const project = (): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });
};

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const run = (root: string, ...args: string[]) => {
  return runCli({
    args,
    cwd: root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'a', CLAUDE_CODE_SESSION_ID: SESSION },
  });
};

/** Lines as they are, hand-written ones included, in the log of the project. */
const raw = (root: string, ...lines: Record<string, unknown>[]): void => {
  EventStore.open({ root }).close();

  const db = new Database(EventStore.fileOf({ root }));

  const indexedLines = lines.entries();

  for (const [index, line] of indexedLines) {
    const ts = typeof line.ts === 'string' ? line.ts : new Date(NOW - 60_000 + index).toISOString();

    db.prepare('INSERT INTO event (line) VALUES (?)').run(
      JSON.stringify({
        id: `raw-line-${index}`,
        ts,
        actor: 'a',
        summary: 's',
        source: 'cli',
        project: 'ACME',
        ...line,
      }),
    );
  }

  db.close();
};

const guard = (root: string): string[] => {
  return FlowGuard.inspect({
    root,
    command: 'git commit -m x',
    cwd: root,
    sessionId: SESSION,
    env: { VULCAN_ACTOR: 'a' },
    isOver: FlowState.isOver,
  }).map((hit) => {
    return hit.decision;
  });
};

const stated = (state: TFlowState, at: number): Record<string, unknown> => {
  return {
    state,
    by: 'a',
    at: new Date(at).toISOString(),
  };
};

describe('a line with no flow id states nothing', () => {
  test.each(['doing', 'ask'] as const)(
    'its %s neither opens nor overrides a flow named Unsorted',
    (state) => {
      const parked = project();

      raw(
        parked,
        { type: 'flow', flowId: 'Unsorted', session: SESSION },
        { type: 'decision', flowId: 'Unsorted', status: 'park' },
        { type: 'flow', said: stated(state, NOW - 50_000) },
      );
      expect(guard(parked)).toEqual(['deny']);

      const dropped = project();

      raw(
        dropped,
        {
          type: 'flow',
          flowId: 'Unsorted',
          session: SESSION,
          said: stated('dropped', NOW - 60_000),
        },
        { type: 'flow', said: stated(state, NOW - 50_000) },
      );
      expect(guard(dropped)).toEqual(['deny']);
    },
  );
});

describe('old reminder marks', () => {
  test('are still removed after seven days', () => {
    const root = project();

    SessionMark.write({
      root,
      folder: EventConstants.REMINDER_DIR,
      actor: 'a',
      now: NOW - 8 * DAY,
    });
    expect(SessionMark.read({ root, folder: EventConstants.REMINDER_DIR, actor: 'a' })).toBe(
      NOW - 8 * DAY,
    );
    SessionMark.write({ root, folder: EventConstants.REMINDER_DIR, actor: 'b', now: NOW });
    expect(
      SessionMark.read({ root, folder: EventConstants.REMINDER_DIR, actor: 'a' }),
    ).toBeUndefined();
    expect(SessionMark.read({ root, folder: EventConstants.REMINDER_DIR, actor: 'b' })).toBe(NOW);
  });
});

describe('StatedLines.shown holds the statement the log reader holds', () => {
  const page = (root: string) => {
    return statedFlows({ root, since: NOW - 7 * DAY });
  };

  const older = (ago: number, state: TFlowState, at: string): Record<string, unknown> => {
    return {
      id: `older-${ago}`,
      type: 'flow',
      flowId: A,
      ts: new Date(NOW - ago * DAY).toISOString(),
      said: { state, by: 'a', at },
    };
  };

  test.each([
    ['a later done with a time out of range', '+010000-01-01T00:00:00.000Z', true],
    ['two times before 1970, the later line first in time', '1960-01-01T00:00:00.000Z', false],
  ])('%s', (_name, bad, hasGood) => {
    const root = project();
    const good = new Date(NOW - 12 * DAY).toISOString();

    raw(
      root,
      older(12, hasGood ? 'doing' : 'waiting', hasGood ? good : '1969-01-01T00:00:00.000Z'),
      older(10, 'done', bad),
      // The newest line, of an earlier release, states nothing.
      { id: 'plain-line', type: 'flow', flowId: A, ts: new Date(NOW - 9 * DAY).toISOString() },
    );

    const over = FlowState.isOver({ events: linesOf(root), flowId: A, key: 'ACME' });

    expect(over).toBe(!hasGood);
    expect(
      page(root).some((flow) => {
        return flow.id === A;
      }),
    ).toBe(hasGood);
    expect(
      FlowOrder.shownOf({ root, key: 'ACME' }).some((flow) => {
        return flow.id === A;
      }),
    ).toBe(hasGood);
  });
});

describe('two moves in one millisecond', () => {
  const three = (): string => {
    const root = project();

    for (const title of ['A', 'B', 'C']) {
      run(root, 'flow', 'add', '--title', title);
    }

    return root;
  };

  const move = (root: string, id: string, onWritten?: () => void) => {
    return FlowOrder.write({
      root,
      id,
      move: { flag: '--top' },
      command: 'x',
      key: 'ACME',
      actor: 'a',
      source: 'cli',
      ...(onWritten === undefined ? {} : { onWritten }),
    });
  };

  const queues = (root: string): IEvent[] => {
    return linesOf(root).filter((line) => {
      return line.type === 'queue';
    });
  };

  test('three moves all hold, each timed after the one before', () => {
    const root = three();
    const spy = spyOn(Date, 'now').mockReturnValue(NOW + 1000);

    try {
      move(root, B);
      move(root, 'VULZ-ACME-3');
      move(root, A);
    } finally {
      spy.mockRestore();
    }

    expect(
      new Set(
        queues(root).map((line) => {
          return line.ts;
        }),
      ).size,
    ).toBe(3);
    expect(queues(root).at(-1)?.queue).toEqual([A, 'VULZ-ACME-3', B]);
  });

  test('a repeated move is timed after its own first line, and the last line in the log holds both', () => {
    const root = three();
    const spy = spyOn(Date, 'now').mockReturnValue(NOW + 1000);
    let calls = 0;

    try {
      move(root, B, () => {
        calls++;

        if (calls === 1) {
          VulzLogger.commit({
            source: 'cli',
            root,
            events: [
              EventLog.build({
                type: 'queue',
                summary: 'other',
                actor: 'o',
                source: 'cli',
                queue: ['VULZ-ACME-3', A, B],
                now: NOW + 999,
              }),
            ],
          });
        }
      });
    } finally {
      spy.mockRestore();
    }

    const [first, ...rest] = queues(root).filter((line) => {
      return line.actor === 'a';
    });

    expect(Date.parse(rest.at(-1)?.ts ?? '')).toBeGreaterThan(Date.parse(first?.ts ?? ''));
    expect(queues(root).at(-1)?.queue).toEqual([B, 'VULZ-ACME-3', A]);
  });
});

describe('nothing is announced before it is written', () => {
  test('a refused move says nothing was added', () => {
    const root = project();

    run(root, 'flow', 'add', '--title', 'A');
    run(root, 'flow', 'set', A, 'dropped');

    const count = linesOf(root).length;
    const result = run(root, 'flow', 'set', A, '--step', 'x', '--top');

    expect(result.code).toBe(2);
    expect(linesOf(root)).toHaveLength(count);
    expect(result.stderr).not.toContain('added:');
  });
});

describe('no suggestion changes a step nobody named', () => {
  const made = (state: TFlowState): string => {
    const root = project();

    run(root, 'flow', 'add', '--title', 'A', '--step', 'one', '--step', 'two');
    run(root, 'flow', 'set', A, state, '--next', 'q');

    return root;
  };

  const reminder = (root: string): string => {
    return (
      PromptContext.build({
        root,
        input: wire({ sessionId: SESSION, cwd: root, hookEventName: 'UserPromptSubmit' }),
        env: { VULCAN_ACTOR: 'a' },
        isOver: FlowState.isClosed,
      })?.hookSpecificOutput.additionalContext ?? ''
    );
  };

  const NAMED = /--(done|drop|open) [0-9]/;

  test.each(['todo', 'waiting', 'doing'] as const)('the reminder of a %s flow', (state) => {
    const text = reminder(made(state));

    expect(text).toContain('--done <number>');
    expect(text).not.toMatch(NAMED);
  });

  test.each([[['--done', '9']], [['--drop', '9']], [['done']]])('the refusal of %j', (args) => {
    const result = run(made('doing'), 'flow', 'set', A, ...args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('<number>');
    expect(
      result.stderr
        .split('\n')
        .filter((line) => {
          return line.includes('bun node_modules');
        })
        .join(),
    ).not.toMatch(NAMED);
  });

  test('opening a step of a done flow suggests opening it with a new state', () => {
    const root = made('doing');

    run(root, 'flow', 'set', A, 'done', '--done', '1', '--done', '2');

    const result = run(root, 'flow', 'set', A, '--open', '1');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`flow set ${A} doing --open <number>`);
  });

  test('an unknown flow id of event add suggests flow add', () => {
    const result = run(
      made('doing'),
      'event',
      'add',
      '--type',
      'deploy',
      '--flow',
      B,
      '--summary',
      's',
    );

    expect(result.stderr).toContain('flow add --title');
    expect(result.stderr).not.toContain('--type flow');
  });
});

describe('reminders that cannot see the flow of the work', () => {
  const texts = (root: string): string[] => {
    const input = (event: string) => {
      return wire({ sessionId: SESSION, cwd: root, hookEventName: event });
    };

    SessionMark.write({
      root,
      folder: EventConstants.OWN_EDIT_DIR,
      actor: SESSION,
      now: NOW,
    });

    return [
      PromptContext.build({
        root,
        input: input('SessionStart'),
        env: { VULCAN_ACTOR: 'a' },
        isOver: FlowState.isClosed,
      })?.hookSpecificOutput.additionalContext ?? '',
      BoardStop.decide({
        root,
        input: input('Stop'),
        env: { VULCAN_ACTOR: 'a' },
        isOver: FlowState.isClosed,
        now: NOW,
      })?.reason ?? '',
    ];
  };

  test.each([
    ['an own flow line from four days ago', { session: SESSION, ago: 4 }],
    ['the flow of another session', { session: 'another', ago: 0 }],
  ])('%s: both say to state that flow, and to add one only if there is none', (_name, opts) => {
    const root = project();

    raw(root, {
      type: 'flow',
      flowId: A,
      session: opts.session,
      ts: new Date(NOW - opts.ago * DAY - 60_000).toISOString(),
      said: stated('doing', NOW - opts.ago * DAY - 60_000),
    });

    const reminderTexts = texts(root);

    for (const text of reminderTexts) {
      expect(text).toContain('flow set <its id> doing');
      expect(text).toContain('only if');
      expect(text.indexOf('flow set <its id>')).toBeLessThan(text.indexOf('flow add'));
    }
  });
});
