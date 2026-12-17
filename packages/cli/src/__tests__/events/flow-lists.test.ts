import { afterAll, describe, expect, test } from 'bun:test';
import { EventLog, EventStore } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const project = (): string => {
  return createProject({
    files: { '.agents/local/vulcan.manifest.json': JSON.stringify({ project: { key: 'ACME' } }) },
  });
};

const cli = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['event', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
  });
};

const flow = (opts: { root: string; extra: string[] }) => {
  return cli({
    root: opts.root,
    args: ['add', '--type', 'flow', '--title', 'Sign in', ...opts.extra],
  });
};

describe('the lists of a flow line', () => {
  test('steps, checks and apps are written in the order the flags came, with their state, and the due date and the ref', () => {
    const root = project();
    const result = flow({
      root,
      extra: [
        '--step',
        'Socket takes the token',
        '--step',
        'Refresh in the network service',
        '--step',
        'Logout clears the session',
        '--check',
        'Sign in, and the token renews on its own',
        '--check',
        'Sign out leaves no old session',
        '--app',
        'web-sale',
        '--app',
        'admin',
        '--due',
        '2026-11-08',
        '--ref',
        'PLANE-3054',
      ],
    });

    expect(result.code, result.stderr).toBe(0);

    const done = runCli({
      args: ['flow', 'set', result.stdout.trim(), '--done', '1', '--done', '3', '--done', '5'],
      cwd: root,
      env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
    });

    expect(done.code, done.stderr).toBe(0);

    const line = EventStore.readAll({ root }).events[1];

    expect(line.steps).toEqual([
      { text: 'Socket takes the token', done: true, n: 1 },
      { text: 'Refresh in the network service', done: false, n: 2 },
      { text: 'Logout clears the session', done: true, n: 3 },
    ]);
    expect(line.checks).toEqual([
      { text: 'Sign in, and the token renews on its own', done: false, n: 4 },
      { text: 'Sign out leaves no old session', done: true, n: 5 },
    ]);
    expect(line.apps).toEqual(['web-sale', 'admin']);
    expect(line.due).toBe('2026-11-08');
    expect(line.ref).toBe('PLANE-3054');
  });

  test('a flow line with no lists has none: an old line stays as it was', () => {
    const root = project();

    expect(flow({ root, extra: ['--next', 'agent-a opens the pull request'] }).code).toBe(0);

    const [line] = EventStore.readAll({ root }).events;

    expect(line.steps).toBeUndefined();
    expect(line.checks).toBeUndefined();
    expect(line.apps).toBeUndefined();
    expect(line.due).toBeUndefined();
  });

  test.each([
    ['a step that is blank', ['--step', '   ']],
    ['a step over 200 characters', ['--step', 'x'.repeat(201)]],
    ['a check over 200 characters', ['--check', 'x'.repeat(201)]],
    ['an app over 40 characters', ['--app', 'x'.repeat(41)]],
    [
      '31 steps',
      Array.from({ length: 31 }, (_, index) => {
        return ['--step', `s${index}`];
      }).flat(),
    ],
    [
      '13 apps',
      Array.from({ length: 13 }, (_, index) => {
        return ['--app', `a${index}`];
      }).flat(),
    ],
    ['a due date that is not a day', ['--due', '08/11/2026']],
    ['a due date that does not exist', ['--due', '2026-02-30']],
    ['a flag with no value', ['--step']],
    ['a text of control characters only', ['--step', '\u0001\u0002']],
    ['a flag where a list text should be', ['--step', '--check', 'x']],
    ['a flag where an app name should be', ['--app', '--due']],
  ])('%s is refused, and nothing is written', (_name, extra) => {
    const root = project();
    const result = flow({ root, extra });

    expect(result.code).toBe(2);
    expect(EventStore.readAll({ root }).events).toEqual([]);
  });

  test('30 steps and 12 apps are the most there is, and are accepted', () => {
    const root = project();
    const extra = [
      ...Array.from({ length: 30 }, (_, index) => {
        return ['--step', `s${index}`];
      }).flat(),
      ...Array.from({ length: 12 }, (_, index) => {
        return ['--app', `a${index}`];
      }).flat(),
    ];

    expect(flow({ root, extra }).code).toBe(0);
  });

  test('the lists and the due date belong to a flow line: another type refuses them', () => {
    const root = project();

    for (const extra of [
      ['--step', 'x'],
      ['--check', 'x'],
      ['--app', 'x'],
      ['--due', '2026-11-08'],
    ]) {
      const result = cli({ root, args: ['add', '--type', 'commit', '--summary', 'x', ...extra] });

      expect(result.code, extra.join(' ')).toBe(2);
      expect(result.stderr).toContain('flow line only');
    }
  });

  test('a secret in a step is redacted, as in every other text of the log', () => {
    const root = project();

    flow({ root, extra: ['--step', 'rotate ghp_abcdefghijklmnopqrstuvwxyz0123456789 now'] });

    expect(JSON.stringify(EventStore.readAll({ root }).events[0].steps)).not.toContain(
      'ghp_abcdefgh',
    );
  });
});

describe('the usage of the command', () => {
  test('a flow line says its lists, its due day and its tracker id', () => {
    const result = runCli({ args: ['flow'], cwd: project(), env: hermeticEnv() });

    for (const flag of ['--step', '--check', '--app', '--due', '--ref']) {
      expect(result.stderr, flag).toContain(flag);
    }
  });
});

describe('reading a line the way it is on disk', () => {
  const parse = (value: object) => {
    return EventLog.parse({
      line: JSON.stringify({
        id: 'x',
        ts: '2026-11-04T09:00:00Z',
        actor: 'a',
        type: 'flow',
        summary: 's',
        source: 'cli',
        ...value,
      }),
    });
  };

  test('what is not a list of items is dropped, the rest is cleaned and cut, and a bad due day drops only the day', () => {
    const event = parse({
      steps: [{ text: 'ok', done: true }, 'not an item', { text: 5 }, { text: 'x'.repeat(400) }],
      checks: 'nope',
      apps: ['a', 5, 'b'],
    });

    expect(event?.steps).toHaveLength(2);
    expect(event?.steps?.[1].text).toHaveLength(200);
    expect(event?.steps?.[0]).toEqual({ text: 'ok', done: true });
    expect(event?.checks).toBeUndefined();
    expect(event?.apps).toEqual(['a', 'b']);
    // A day that is no day is dropped, and the line is still a line; so is 2026-02-30 (the writer refuses it too).
    expect(parse({ due: 'next week' })?.due).toBeUndefined();
    expect(parse({ due: '2026-02-30' })?.due).toBeUndefined();
    expect(parse({ due: 'next week' })?.summary).toBe('s');
    expect(parse({ due: '2026-11-08' })?.due).toBe('2026-11-08');
  });
});

describe('the deploy type and the model of a session', () => {
  test('a deploy line is a line of its flow, like a merge', () => {
    const root = project();
    const made = flow({ root, extra: [] }).stdout.trim();
    const result = cli({
      root,
      args: ['add', '--type', 'deploy', '--summary', 'block 10', '--flow', made],
    });

    expect(result.code, result.stderr).toBe(0);
    expect(
      EventStore.readAll({ root }).events.map((event) => {
        return event.type;
      }),
    ).toEqual(['flow', 'deploy']);
  });
});
