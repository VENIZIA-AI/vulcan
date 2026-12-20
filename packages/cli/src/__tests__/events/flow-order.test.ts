import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { EventLog, EventStore } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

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

const cli = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: opts.args,
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
  });
};

const flowsOf = (root: string) => {
  return EventStore.readAll({ root }).events.filter((line) => {
    return line.type === 'flow';
  });
};

const open = (root: string): string => {
  return cli({
    root,
    args: ['flow', 'add', '--title', 'Sign in', '--step', 'Token'],
  }).stdout.trim();
};

describe('the removed --order flag', () => {
  test('--order none on a new flow is refused', () => {
    const root = project();
    const result = cli({ root, args: ['flow', 'add', '--title', 'X', '--order', 'none'] });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--top, --after');
    expect(flowsOf(root)).toHaveLength(0);
  });

  test('--order is refused on a new flow and on another line, and nothing is written', () => {
    const root = project();

    open(root);

    expect(cli({ root, args: ['flow', 'add', '--title', 'X', '--order', 'abc'] }).code).toBe(2);
    expect(
      cli({ root, args: ['event', 'add', '--type', 'note', '--summary', 'x', '--order', '2'] })
        .code,
    ).toBe(2);
    expect(flowsOf(root)).toHaveLength(1);
  });
});

describe('the order in the log', () => {
  test('an old line with no order is valid, and a line keeps a valid order through the file', () => {
    const old = EventLog.parse({
      line: JSON.stringify({
        id: 'a',
        ts: '2026-11-01T08:00:00.000Z',
        actor: 'x',
        type: 'flow',
        source: 'cli',
        summary: 'Old',
        flowId: 'F-1',
      }),
    });

    expect(old?.summary).toBe('Old');
    expect(old?.order).toBeUndefined();

    const kept = EventLog.parse({
      line: JSON.stringify(
        EventLog.build({ type: 'flow', summary: 'New', actor: 'x', source: 'cli', order: 5 }),
      ),
    });

    expect(kept?.order).toBe(5);
  });

  test('an order that is not a positive whole number is dropped, and the line stays a line', () => {
    for (const order of [0, -2, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(
        EventLog.build({ type: 'flow', summary: 'A', actor: 'x', source: 'cli', order }).order,
      ).toBeUndefined();
    }

    const parsed = EventLog.parse({
      line: JSON.stringify({
        id: 'a',
        ts: '2026-11-01T08:00:00.000Z',
        actor: 'x',
        type: 'flow',
        source: 'cli',
        summary: 'A',
        order: '3',
      }),
    });

    expect(parsed?.summary).toBe('A');
    expect(parsed?.order).toBeUndefined();
  });
});
