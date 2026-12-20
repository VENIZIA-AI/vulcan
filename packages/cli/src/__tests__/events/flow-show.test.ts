import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { EventStore, FlowShow } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const ACTOR = 'pnt-vulcan-1';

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

const run = (opts: { root: string; args: string[]; env?: Record<string, string> }) => {
  return runCli({
    args: opts.args,
    cwd: opts.root,
    // The runner's own session id would be found in the log and pick the flow: a test names its session or has none.
    env: { ...hermeticEnv(), VULCAN_ACTOR: ACTOR, CLAUDE_CODE_SESSION_ID: '', ...opts.env },
  });
};

const open = (root: string, title: string, env: Record<string, string> = {}): string => {
  return run({
    root,
    env,
    args: [
      'flow',
      'add',
      '--title',
      title,
      '--why',
      'Users cannot log in',
      '--step',
      'Token',
      '--step',
      'Refresh',
    ],
  }).stdout.trim();
};

const show = (root: string, ...args: string[]) => {
  return run({ root, args: ['flow', 'show', ...args], env: { CLAUDE_CODE_SESSION_ID: SESSION } });
};

describe('vulcan flow show', () => {
  test('the checks are printed beside the steps, as text and as JSON', () => {
    const root = project();
    const id = run({
      root,
      args: [
        'flow',
        'add',
        '--title',
        'Sign in',
        '--step',
        'Token',
        '--check',
        'It renews',
        '--check',
        'It expires',
      ],
    }).stdout.trim();

    run({ root, args: ['flow', 'set', id, '--done', '2'] });

    const text = show(root, id).stdout;
    const json = JSON.parse(show(root, id, '--json').stdout);

    expect(text).toContain('steps:\n  [ ] 1 Token');
    expect(text).toContain('checks:\n  [x] 2 It renews\n  [ ] 3 It expires');
    expect(json.checks).toEqual([
      { text: 'It renews', isDone: true, n: 2 },
      { text: 'It expires', isDone: false, n: 3 },
    ]);
  });

  test('a flow by its id: title, state, owner, why, steps and place, as text and as JSON', () => {
    const root = project();
    const id = open(root, 'Sign in');

    run({ root, args: ['flow', 'set', id, 'doing', '--done', '1'] });

    const text = show(root, id);
    const json = JSON.parse(show(root, id, '--json').stdout);

    expect(text.code).toBe(0);
    expect(text.stdout).toContain(`${id}  Sign in`);
    expect(text.stdout).toContain('state: doing since');
    expect(text.stdout).toContain(`owner: ${ACTOR}`);
    expect(text.stdout).toContain('why: Users cannot log in');
    expect(text.stdout).toContain('[x] 1 Token');
    expect(text.stdout).toContain('[ ] 2 Refresh');
    expect(json).toMatchObject({ id, title: 'Sign in', state: 'doing', owner: ACTOR, position: 1 });
    expect(json.steps).toEqual([
      { text: 'Token', isDone: true, n: 1 },
      { text: 'Refresh', isDone: false, n: 2 },
    ]);
    expect(json.checks).toEqual([]);
    expect(text.stdout).not.toContain('checks:');
    expect(Object.keys(json).sort()).toEqual(
      [
        'checks',
        'context',
        'events',
        'id',
        'links',
        'next',
        'owner',
        'position',
        'since',
        'state',
        'steps',
        'title',
        'why',
      ]
        .filter((key) => {
          return key in json;
        })
        .sort(),
    );
  });

  test('--events keeps the last n events of the flow', () => {
    const root = project();
    const id = open(root, 'Sign in');

    run({ root, args: ['flow', 'set', id, 'doing'] });
    run({ root, args: ['flow', 'set', id, '--next', 'a'] });
    run({ root, args: ['flow', 'set', id, '--next', 'b'] });

    expect(JSON.parse(show(root, id, '--json', '--events', '2').stdout).events).toHaveLength(2);
    expect(JSON.parse(show(root, id, '--json', '--events', '0').stdout).events).toHaveLength(0);
  });

  test('a pull request line of the flow is a link', () => {
    const root = project();
    const id = open(root, 'Sign in');

    run({
      root,
      args: ['event', 'add', '--type', 'pr', '--summary', 'opened', '--flow', id, '--ref', '#12'],
    });

    expect(JSON.parse(show(root, id, '--json').stdout).links).toEqual(['#12']);
  });

  test('with no id: the flow of the Claude session, else the only flow being done', () => {
    const root = project();
    const first = open(root, 'First', { CLAUDE_CODE_SESSION_ID: SESSION });

    open(root, 'Second');
    run({ root, args: ['flow', 'set', first, 'doing'] });

    expect(JSON.parse(show(root, '--json').stdout).id).toBe(first);

    const other = run({ root, args: ['flow', 'show', '--json'] });

    expect(JSON.parse(other.stdout).id).toBe(first);
  });

  test('with no id and two flows being done and no session: exit 1 with the list', () => {
    const root = project();
    const first = open(root, 'First');
    const second = open(root, 'Second');

    run({ root, args: ['flow', 'set', first, 'doing'] });
    run({ root, args: ['flow', 'set', second, 'doing'] });

    const none = run({ root, args: ['flow', 'show'] });

    expect(none.code).toBe(1);
    expect(none.stderr).toContain(first);
    expect(none.stderr).toContain(second);
  });

  test('exit codes: no database 1, an unknown flow and another project key 2 with the nearest ids, bad arguments 2', () => {
    const root = project();

    expect(show(root, 'VULZ-ACME-1').code).toBe(1);
    expect(show(root, 'VULZ-ACME-1').stderr).toContain('vulz.db does not exist');

    const id = open(root, 'Sign in');
    const unknown = show(root, 'VULZ-ACME-99');
    const foreign = show(root, 'VULZ-OTHER-1');

    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain(id);
    expect(foreign.code).toBe(2);
    expect(foreign.stderr).toContain('belongs to the project OTHER');
    expect(show(root, id, '--events', 'x').code).toBe(2);
    expect(show(root, id, '--bogus').code).toBe(2);
    expect(show(root, id, 'VULZ-ACME-2').code).toBe(2);
  });

  test('it writes nothing: the log is the same after', () => {
    const root = project();
    const id = open(root, 'Sign in');
    const before = EventStore.readAll({ root }).events.length;

    show(root, id);
    show(root, id, '--json');

    expect(EventStore.readAll({ root }).events).toHaveLength(before);
  });

  test('the view is the fold the board uses: the state is the stated one', () => {
    const root = project();
    const id = open(root, 'Sign in');

    run({ root, args: ['flow', 'set', id, 'waiting', '--next', 'review by Phat'] });

    const result = FlowShow.view({ root, cwd: root, id, events: 5, env: {} });

    expect(result.isFound && result.view.state).toBe('waiting');
    expect(result.isFound && result.view.next).toBe('review by Phat');
  });
});
