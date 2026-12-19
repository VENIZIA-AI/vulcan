import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { FlowLineReader } from '../../events/fold/line-reader.ts';
import {
  EventLog,
  EventStore,
  FlowOrder,
  FlowSteps,
  RemovedFlowForms,
  VulzLogger,
} from '../../events/index.ts';
import type { IEvent } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const A = 'VULZ-ACME-1';

const B = 'VULZ-ACME-2';

const DAY = 24 * 60 * 60 * 1000;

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

const two = (): string => {
  const root = project();

  run(root, 'flow', 'add', '--title', 'A');
  run(root, 'flow', 'add', '--title', 'B');

  return root;
};

const append = (root: string, opts: { type: IEvent['type']; ahead: number; queue?: string[] }) => {
  return VulzLogger.commit({
    source: 'cli',
    root,
    events: [
      EventLog.build({
        type: opts.type,
        summary: 'ahead',
        actor: 'a',
        source: 'cli',
        now: Date.now() + opts.ahead,
        ...(opts.type === 'flow' ? { flowId: A } : {}),
        ...(opts.queue === undefined ? {} : { queue: opts.queue }),
      }),
    ],
  });
};

describe('a line this release writes is later than the ones before it', () => {
  test('a move holds after an order line stamped by a clock that is ahead', () => {
    const root = two();

    append(root, { type: 'queue', ahead: DAY, queue: [A, B] });
    expect(run(root, 'flow', 'set', B, '--top').code).toBe(0);
    expect(FlowOrder.idsOf({ root, key: 'ACME' })).toEqual([B, A]);
  });

  test('a change holds after a flow line stamped by a clock that is ahead', () => {
    const root = two();

    append(root, { type: 'flow', ahead: DAY });
    expect(run(root, 'flow', 'set', A, 'doing', '--title', 'New', '--next', 'n').code).toBe(0);

    const last = FlowSteps.lastLine({ events: linesOf(root), flowId: A });

    expect(last).toMatchObject({ summary: 'New', next: 'n', said: { state: 'doing' } });
  });

  test('a move that other moves keep replacing fails and says what it wrote', () => {
    const root = two();
    const result = FlowOrder.write({
      root,
      id: B,
      move: { flag: '--top' },
      command: 'x',
      key: 'ACME',
      actor: 'a',
      source: 'cli',
      onWritten: () => {
        // The next try then writes at a later millisecond, so no two order lines share a time.
        Bun.sleepSync(2);

        const ours = linesOf(root).findLast((event) => {
          return event.type === 'queue';
        });

        VulzLogger.commit({
          source: 'cli',
          root,
          events: [
            EventLog.build({
              type: 'queue',
              summary: 'other',
              actor: 'other',
              source: 'cli',
              queue: [A, B],
              now: Date.parse(ours?.ts ?? '') - 1,
            }),
          ],
        });
      },
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.message).toContain('3 order line(s) were written');
  });
});

describe('the order is stored whole, and moves name flows as set does', () => {
  test('more than 200 flows are all stored', () => {
    const queue = Array.from({ length: 250 }, (_, at) => {
      return `VULZ-ACME-${at + 1}`;
    });
    const line = EventLog.build({ type: 'queue', summary: 's', actor: 'a', source: 'cli', queue });

    expect(EventLog.parse({ line: JSON.stringify(line) })?.queue).toHaveLength(250);
  });

  test('the older form of an id moves its flow, also after --after', () => {
    const root = two();

    expect(run(root, 'flow', 'set', 'F-2', '--top').code).toBe(0);
    expect(FlowOrder.idsOf({ root, key: 'ACME' })).toEqual([B, A]);
    expect(run(root, 'flow', 'set', B, '--after', 'F-1').code).toBe(0);
    expect(FlowOrder.idsOf({ root, key: 'ACME' })).toEqual([A, B]);
  });

  test.each([[['VULZ-ACME-9', '--top']], [[A, '--after', 'VULZ-ACME-9']]])(
    'an unknown id in %j is called unknown, and writes nothing',
    (args) => {
      const root = two();
      const count = linesOf(root).length;
      const result = run(root, 'flow', 'set', ...args);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('no flow VULZ-ACME-9');
      expect(linesOf(root)).toHaveLength(count);
    },
  );
});

describe('small things', () => {
  test('a queue line is no activity of an agent', () => {
    const agents = {};

    FlowLineReader.moveAgent({
      agents,
      line: EventLog.build({
        type: 'queue',
        summary: 'x --top',
        actor: 'a',
        source: 'cli',
        queue: [],
      }),
    });
    expect(agents).toEqual({});
  });

  const printed: Record<string, string> = { ...RemovedFlowForms.OF, step: RemovedFlowForms.STEP };

  test.each([
    ['step', ['set', B, '--done', '1']],
    ['step', ['set', B, '--step', 'two']],
    ['step', ['set', B, '--drop', '1']],
    ['step', ['set', B, '--open', '1']],
    ['step', ['set', B, '--next', 'n']],
    ['step', ['set', B, '--context', 'c']],
    ['--order', ['set', B, '--top']],
    ['--order', ['set', B, '--after', A]],
    ['--order', ['set', A, '--end']],
    ['--step-done', ['add', '--title', 'C', '--step', 'one']],
    ['--step-done', ['set', B, '--done', '1']],
    ['--check-done', ['add', '--title', 'C', '--check', 'one']],
    ['--flow', ['set', B, '--title', 't', '--why', 'w', '--context', 'c', '--next', 'n']],
  ])('what replaces %s runs as printed: %j', (form, args) => {
    const root = project();

    run(root, 'flow', 'add', '--title', 'A');
    run(root, 'flow', 'add', '--title', 'B', '--step', 'one');

    const flags = args.filter((arg) => {
      return arg.startsWith('--');
    });

    for (const flag of flags) {
      expect(printed[form]).toContain(flag);
    }

    expect(run(root, 'flow', ...args).code).toBe(0);
  });

  test('every flow add a removed form suggests carries a title', () => {
    const removedForms = Object.values(RemovedFlowForms.OF);

    for (const text of removedForms) {
      const addMatches = text.matchAll(/vulcan flow add[^,]*/g);

      for (const [command] of addMatches) {
        expect(command).toContain('--title');
      }
    }
  });
});
