import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { FlowFold } from '../../events/fold/fold.ts';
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
  return runCli({ args, cwd: root, env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' } });
};

const three = (): string => {
  const root = project();

  for (const title of ['A', 'B', 'C']) {
    run(root, 'flow', 'add', '--title', title, '--step', 'one');
  }

  return root;
};

const orderOf = (root: string) => {
  return FlowOrder.idsOf({ root, key: 'ACME' });
};

const queues = (root: string) => {
  return linesOf(root).filter((line) => {
    return line.type === 'queue';
  });
};

const boardOf = (events: IEvent[]) => {
  const read = FlowFold.fromLog({ events });

  return FlowFold.fold({
    events: read.events,
    owner: 'o',
    ...(read.queue === undefined ? {} : { queue: read.queue }),
  }).flows;
};

const line = (opts: Partial<IEvent> & { ago: number; type?: IEvent['type'] }): IEvent => {
  return EventLog.build({
    type: opts.type ?? 'flow',
    summary: opts.summary ?? 't',
    actor: 'a',
    source: 'cli',
    now: Date.now() - opts.ago,
    ...(opts.flowId === undefined ? {} : { flowId: opts.flowId }),
    ...(opts.steps === undefined ? {} : { steps: opts.steps }),
    ...(opts.said === undefined ? {} : { said: opts.said }),
    ...(opts.queue === undefined ? {} : { queue: opts.queue }),
    ...(opts.order === undefined ? {} : { order: opts.order }),
  });
};

describe('the work order is one list', () => {
  test('a new flow goes last, and a move writes one queue line with the whole list', () => {
    const root = three();

    expect(orderOf(root)).toEqual([A, B, C]);
    expect(queues(root)).toEqual([]);

    const moved = run(root, 'flow', 'set', C, '--top');

    expect(moved.code).toBe(0);
    expect(moved.stderr).toContain(`order: 1 ${C}, 2 ${A}, 3 ${B}`);
    expect(
      queues(root).map((event) => {
        return event.queue;
      }),
    ).toEqual([[C, A, B]]);
    expect(
      linesOf(root).filter((event) => {
        return event.type === 'flow';
      }),
    ).toHaveLength(3);
    run(root, 'flow', 'set', C, '--after', A);
    expect(orderOf(root)).toEqual([A, C, B]);
    run(root, 'flow', 'set', A, '--end');
    expect(orderOf(root)).toEqual([C, B, A]);
  });

  test('a state and a move in one command write both lines', () => {
    const root = three();

    expect(run(root, 'flow', 'set', B, 'doing', '--top').code).toBe(0);
    expect(
      linesOf(root)
        .slice(-2)
        .map((event) => {
          return event.type;
        }),
    ).toEqual(['flow', 'queue']);
    expect(orderOf(root)).toEqual([B, A, C]);
  });

  test('todo and doing are numbered; waiting keeps its place without a number; done and dropped leave', () => {
    const root = three();

    run(root, 'flow', 'set', A, 'waiting');
    run(root, 'flow', 'set', B, 'dropped');

    const flows = boardOf(linesOf(root));

    const of = (id: string) => {
      return flows.find((flow) => {
        return flow.id === id;
      });
    };

    expect([of(A)?.place, of(A)?.order]).toEqual([0, undefined]);
    expect([of(B)?.place, of(B)?.order]).toEqual([undefined, undefined]);
    expect([of(C)?.place, of(C)?.order]).toEqual([1, 1]);
  });

  test.each([
    [['--after', 'VULZ-ACME-9'], 'no flow VULZ-ACME-9'],
    [['--after', A], '--after needs another open flow'],
    [['--top', '--end'], 'give one of'],
    [['dropped', '--top'], 'is over'],
  ])('%j is refused and writes nothing', (args, message) => {
    const root = three();
    const count = linesOf(root).length;
    const result = run(root, 'flow', 'set', A, ...args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(linesOf(root)).toHaveLength(count);
  });

  test('a move whose base another move replaced is made again, so both hold', () => {
    const root = three();

    FlowOrder.write({
      root,
      id: B,
      move: { flag: '--top' },
      command: 'x',
      key: 'ACME',
      actor: 'later',
      source: 'cli',
      onWritten: (() => {
        let isDone = false;

        return () => {
          if (!isDone) {
            isDone = true;
            // A line stamped before ours, from a session that moved A behind C while we were reading.
            const ours = queues(root).at(-1);

            VulzLogger.commit({
              source: 'cli',
              root,
              events: [
                EventLog.build({
                  type: 'queue',
                  summary: 'other',
                  actor: 'other',
                  source: 'cli',
                  queue: [A, C, B],
                  now: Date.parse(ours?.ts ?? '') - 1,
                }),
              ],
            });
          }
        };
      })(),
    });
    // B to the front of the order the other session wrote, which put C before B.
    expect(orderOf(root)).toEqual([B, A, C]);
    expect(queues(root)).toHaveLength(3);
  });

  test('numbers an earlier release gave order the flows until the first move', () => {
    const flows = boardOf([
      line({ flowId: A, ago: 3000, order: 2 }),
      line({ flowId: B, ago: 2000, order: 1 }),
      line({ flowId: C, ago: 1000 }),
    ]);

    expect(
      flows.map((flow) => {
        return [flow.id, flow.order];
      }),
    ).toEqual([
      [A, 2],
      [B, 1],
      [C, 3],
    ]);
  });

  test('a queue line is not a line of any flow, and event add cannot write one', () => {
    const root = three();

    run(root, 'flow', 'set', C, '--top');
    expect(
      boardOf(linesOf(root))
        .map((flow) => {
          return flow.id;
        })
        .sort(),
    ).toEqual([A, B, C]);
    expect(run(root, 'event', 'add', '--type', 'queue', '--summary', 's').code).toBe(2);
  });
});

describe('the removed forms say what replaces them', () => {
  test.each([
    [['flow', 'step', '--flow', A, '--done', 'one'], 'flow'],
    [['event', 'step', '--flow', A, '--done', 'one'], 'event'],
    [['flow', 'add', '--flow', A, '--title', 't'], 'flow set <flow id> --title'],
    [['flow', 'add', '--title', 't', '--order', '1'], '--top, --after'],
    [['flow', 'add', '--title', 't', '--step-done', 's'], 'flow set <flow id> --done'],
    [['flow', 'add', '--title', 't', '--check-done', 's'], 'flow set <flow id> --done'],
  ])('%j', (args, message) => {
    const root = three();
    const count = linesOf(root).length;
    const result = run(root, ...args);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('flow set');
    expect(result.stderr).toContain(
      message === 'flow' || message === 'event' ? 'flow set' : message,
    );
    expect(linesOf(root)).toHaveLength(count);
  });

  test('event add keeps --flow for the lines of a flow', () => {
    const root = three();

    expect(run(root, 'event', 'add', '--type', 'deploy', '--flow', A, '--summary', 's').code).toBe(
      0,
    );
  });
});
