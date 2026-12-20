import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test';
import { EventCommand } from '../../events/command.ts';
import type { TFlowOrder } from '../../events/flow-order.ts';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import { EventLog, EventStore, FlowOrder, VulzLogger } from '../../events/index.ts';
import type { IEvent } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const A = 'VULZ-ACME-1';

const B = 'VULZ-ACME-2';

const C = 'VULZ-ACME-3';

const run = (root: string, ...args: string[]) => {
  return runCli({ args, cwd: root, env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' } });
};

const project = (): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });

  for (const title of ['A', 'B', 'C']) {
    run(root, 'flow', 'add', '--title', title);
  }

  return root;
};

const linesOf = (root: string): IEvent[] => {
  return EventStore.readAll({ root }).events;
};

const move = (root: string, id: string, flag: string): TFlowOrder => {
  return FlowOrder.write({
    root,
    id,
    move: { flag },
    command: 'x',
    key: 'ACME',
    actor: id,
    source: 'cli',
  });
};

describe('two real moves, the second made while the first is about to write', () => {
  /**
   * The first move has read the log and built its line; the second runs whole; then the first line is appended. Ids are
   * given in the order the lines are built, so which line sorts first does not depend on luck.
   */
  const both = (root: string, clock: () => number) => {
    let ids = 0;
    let other: TFlowOrder | undefined;
    const append = VulzLogger.commit.bind(VulzLogger);
    const spies = [
      spyOn(Date, 'now').mockImplementation(clock),
      spyOn(EventLog, 'newId').mockImplementation(() => {
        return `id-${String(++ids).padStart(6, '0')}`;
      }),
      spyOn(VulzLogger, 'commit').mockImplementation((opts) => {
        if (other === undefined) {
          other = { ok: false, message: 'running' };
          other = move(root, B, '--end');
        }

        return append(opts);
      }),
    ];

    try {
      return { first: move(root, C, '--top'), second: other };
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }
  };

  const finalOrder = (root: string): string[] | undefined => {
    return linesOf(root).findLast((line) => {
      return line.type === 'queue';
    })?.queue;
  };

  const expectBoth = (root: string, result: ReturnType<typeof both>): void => {
    expect(result.first.ok).toBe(true);
    expect(result.second?.ok).toBe(true);
    expect(finalOrder(root)).toEqual([C, A, B]);
  };

  test('in one millisecond', () => {
    const root = project();
    const now = Date.now() + 1000;

    expectBoth(
      root,
      both(root, () => {
        return now;
      }),
    );
  });

  test('with the newest order line ahead of the clock', () => {
    const root = project();
    const now = Date.now() + 1000;

    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'queue',
          summary: 'ahead',
          actor: 'z',
          source: 'cli',
          queue: [A, B, C],
          now: now + 60_000,
        }),
      ],
    });
    expectBoth(
      root,
      both(root, () => {
        return now;
      }),
    );
  });

  test('with a clock that goes on', () => {
    const root = project();
    let now = Date.now() + 1000;

    expectBoth(
      root,
      both(root, () => {
        return ++now;
      }),
    );
  });

  /** The second move starts after the first line is in the log, and runs whole while the first is finishing. */
  test.each([
    ['--top', [C, B, A]],
    ['--end', [C, A, B]],
  ])(
    'a later move %s that saw the first one: both stay, and the one made again last takes the place',
    (flag, final) => {
      const root = project();
      let second: TFlowOrder | undefined;
      const first = FlowOrder.write({
        root,
        id: C,
        move: { flag: '--top' },
        command: 'x',
        key: 'ACME',
        actor: C,
        source: 'cli',
        onWritten: () => {
          if (second === undefined) {
            // A later millisecond than the line just written, and before the repeat.
            Bun.sleepSync(3);
            second = move(root, B, flag);
            Bun.sleepSync(3);
          }
        },
      });

      expect(first.ok).toBe(true);
      expect(second?.ok).toBe(true);
      // With --top the earlier release of this rule ended B, C, A: the move written later held the place.
      expect(finalOrder(root)).toEqual(final);
    },
  );

  test('a move made after another one has finished succeeds at its first try', () => {
    const root = project();

    expect(move(root, C, '--top').ok).toBe(true);
    expect(move(root, B, '--end').ok).toBe(true);
    expect(
      linesOf(root).filter((line) => {
        return line.type === 'queue';
      }),
    ).toHaveLength(2);
    expect(finalOrder(root)).toEqual([C, A, B]);
  });
});

describe('a hand-written statement nested very deep', () => {
  test('is refused by the database, so it can never stop the page from reading the log', () => {
    const root = project();
    const ts = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const deep = `${'['.repeat(50_000)}${']'.repeat(50_000)}`;

    EventStore.open({ root }).close();

    const db = new Database(EventStore.fileOf({ root }));

    expect(() => {
      return db
        .prepare('INSERT INTO event (line) VALUES (?)')
        .run(
          `{"id":"deep-line","ts":"${ts}","actor":"a","type":"flow","summary":"s","source":"cli","project":"ACME","flowId":"${A}","said":{"state":"doing","at":"${ts}","by":${deep}}}`,
        );
    }).toThrow('malformed JSON');
    db.close();

    expect(() => {
      return StatedLines.read({ root, since: Date.now() - 86_400_000, key: 'ACME' });
    }).not.toThrow();
  });
});

describe('what a refusal and an overlap say', () => {
  test('a refused title of a done flow suggests stating it doing, not adding a step', () => {
    const root = project();

    run(root, 'flow', 'set', A, 'done');
    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: 'A',
          actor: 'old',
          source: 'cli',
          flowId: A,
          steps: [{ text: 'left open', done: false }],
          now: Date.now() + 1000,
        }),
      ],
    });

    const result = run(root, 'flow', 'set', A, '--title', 'New');
    const suggested = result.stderr.split('\n').filter((line) => {
      return line.includes('bun node_modules');
    });

    expect(result.code).toBe(2);
    expect(suggested.join()).toContain(`flow set ${A} doing`);
    expect(suggested.join()).not.toContain('--step');
  });

  /** A change of `A` with another line of it appended just before this one; returns what was said. */
  const overlapped = async (root: string, ...args: string[]): Promise<string> => {
    const append = VulzLogger.commit.bind(VulzLogger);
    const said: string[] = [];
    let isFirst = true;
    const spies = [
      spyOn(process.stderr, 'write').mockImplementation((text) => {
        said.push(String(text));

        return true;
      }),
      spyOn(process.stdout, 'write').mockImplementation(() => {
        return true;
      }),
      spyOn(VulzLogger, 'commit').mockImplementation((opts) => {
        if (isFirst) {
          isFirst = false;
          append({
            root: opts.root,
            source: 'cli',
            events: [
              EventLog.build({
                type: 'flow',
                summary: 'other',
                actor: 'o',
                source: 'cli',
                flowId: A,
              }),
            ],
          });
        }

        return append(opts);
      }),
    ];

    try {
      await EventCommand.run({ args: ['set', A, ...args], cwd: root });
    } finally {
      for (const spy of spies) {
        spy.mockRestore();
      }
    }

    return said.join('');
  };

  test('an overlap speaks of a number only where one was said', async () => {
    const named = await overlapped(project(), '--step', 's');
    const plain = await overlapped(project(), '--title', 'New');

    expect(named).toContain('a number said above');
    expect(plain).toContain('may have met this one');
    expect(plain).not.toContain('number');
  });
});
