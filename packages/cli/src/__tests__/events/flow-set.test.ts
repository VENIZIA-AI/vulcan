import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { BoardConstants, BoardStates } from '../../board/common/index.ts';
import {
  EventConstants,
  EventLog,
  EventStore,
  FlowState,
  FlowStateRules,
  FlowStates,
  FlowSteps,
  VulzLogger,
} from '../../events/index.ts';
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

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const lastOf = (root: string) => {
  return linesOf(root).at(-1);
};

const run = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: opts.args,
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: ACTOR, CLAUDE_CODE_SESSION_ID: SESSION },
  });
};

const open = (root: string, ...more: string[]): string => {
  return run({
    root,
    args: [
      'flow',
      'add',
      '--title',
      'Sign in',
      '--step',
      'Token',
      '--step',
      'Refresh token',
      ...more,
    ],
  }).stdout.trim();
};

const set = (root: string, ...args: string[]) => {
  return run({ root, args: ['flow', 'set', ...args] });
};

const closed = (root: string, id: string) => {
  return FlowState.isClosed({ events: linesOf(root), flowId: id, key: 'ACME' });
};

const refused = (root: string, id: string) => {
  return FlowState.isOver({ events: linesOf(root), flowId: id, key: 'ACME' });
};

describe('one list of states', () => {
  test('the board, the rules and the command hold the same states', () => {
    expect([...BoardStates.ORDER].sort()).toEqual([...FlowStates.values()].sort());
    expect(Object.keys(FlowStateRules.OF).sort()).toEqual([...FlowStates.values()].sort());
  });

  test('the board knows a flow id as the log does', () => {
    expect(BoardConstants.FLOW_ID.source).toBe(EventConstants.FLOW_EXACT.source);
  });

  test('help names every state with its meaning', () => {
    const help = run({ root: project(), args: ['help', 'flow'] }).stdout.replace(/\s+/g, ' ');

    const stateRuleEntries = Object.entries(FlowStateRules.OF);

    for (const [state, rule] of stateRuleEntries) {
      expect(help).toContain(`${state} (${rule.meaning}`);
    }
  });
});

describe('vulcan flow set: the stated state', () => {
  test('a new flow is todo, stated by who made it', () => {
    const root = project();

    open(root);
    expect(lastOf(root)?.said).toMatchObject({ state: 'todo', by: ACTOR });
  });

  test.each([
    ['todo', false, true],
    ['doing', false, false],
    ['waiting', false, true],
    ['dropped', true, true],
  ])('%s: closed %p, refuses a commit %p', (state, isClosed, isRefused) => {
    const root = project();
    const id = open(root);

    expect(set(root, id, state).code).toBe(0);
    expect(lastOf(root)?.said).toMatchObject({ state, by: ACTOR });
    expect(lastOf(root)?.session).toBe(SESSION);
    expect(closed(root, id)).toBe(isClosed);
    expect(refused(root, id)).toBe(isRefused);
  });

  test('a deploy or a merge does not close a flow that says doing', () => {
    const root = project();
    const id = open(root);

    set(root, id, 'doing');
    run({
      root,
      args: ['event', 'add', '--type', 'deploy', '--flow', id, '--summary', 'part one'],
    });
    run({
      root,
      args: ['event', 'add', '--type', 'pr', '--flow', id, '--summary', 'm', '--ref', 'merged:4'],
    });
    expect(closed(root, id)).toBe(false);
    expect(refused(root, id)).toBe(false);
  });

  test('a commit does not reopen a flow that says done', () => {
    const root = project();
    const id = open(root);

    set(root, id, 'done', '--done', '1', '--done', '2');
    run({ root, args: ['event', 'add', '--type', 'commit', '--flow', id, '--summary', 'late'] });
    expect(closed(root, id)).toBe(true);
    expect(refused(root, id)).toBe(true);
  });

  test('a later line that repeats no state, or an older one, does not replace the newest statement', () => {
    const root = project();
    const id = open(root);

    set(root, id, 'doing');
    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: 'Sign in again',
          actor: ACTOR,
          source: 'cli',
          flowId: id,
        }),
      ],
    });
    expect(lastOf(root)?.summary).toBe('Sign in again');
    expect(FlowSteps.lastLine({ events: linesOf(root), flowId: id })?.said?.state).toBe('doing');
    expect(refused(root, id)).toBe(false);
  });

  test('ask needs the question, and says the command with the id', () => {
    const root = project();
    const id = open(root);
    const count = linesOf(root).length;
    const result = set(root, id, 'ask');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`flow set ${id} ask --next`);
    expect(linesOf(root)).toHaveLength(count);
    expect(set(root, id, 'ask', '--next', 'A or B?').code).toBe(0);
    expect(lastOf(root)?.next).toBe('A or B?');
    expect(refused(root, id)).toBe(false);
  });

  test('done is refused while a step is open, lists them, and writes nothing', () => {
    const root = project();
    const id = open(root);
    const count = linesOf(root).length;
    const result = set(root, id, 'done', '--done', '2');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('open: 1 Token');
    expect(result.stderr).toContain(`flow set ${id} done --drop <number>`);
    expect(linesOf(root)).toHaveLength(count);
  });
});

describe('vulcan flow set: steps, checks and fields', () => {
  test('--done sets one step done by its number; --step adds one; --open opens a done one again', () => {
    const root = project();
    const id = open(root);

    expect(set(root, id, '--done', '2', '--step', 'Logout').code).toBe(0);
    expect(lastOf(root)?.steps).toEqual([
      { text: 'Token', done: false, n: 1 },
      { text: 'Refresh token', done: true, n: 2 },
      { text: 'Logout', done: false, n: 3 },
    ]);
    set(root, id, '--open', '2');
    expect(lastOf(root)?.steps?.[1]).toEqual({ text: 'Refresh token', done: false, n: 2 });
  });

  test.each([
    ['--done', '9', 'no step or check with that number'],
    ['--open', '9', 'no step or check with that number'],
    ['--drop', 'Token', 'no step or check with that number'],
  ])('%s %s is refused and writes nothing', (flag, part, message) => {
    const root = project();
    const id = open(root);
    const count = linesOf(root).length;
    const result = set(root, id, flag, part);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain(`flow set ${id} ${flag}`);
    expect(linesOf(root)).toHaveLength(count);
  });

  test('--drop removes a step or a check, keeps it in the history, and the last one does not come back', () => {
    const root = project();
    const id = open(root, '--check', 'Signs in');

    set(root, id, '--drop', '3');
    expect(lastOf(root)?.removed).toEqual(['Signs in']);
    expect(lastOf(root)?.checks).toBeUndefined();
    set(root, id, '--drop', '2');
    set(root, id, '--drop', '1');
    set(root, id, '--next', 'later');
    expect(FlowSteps.lastLine({ events: linesOf(root), flowId: id })?.steps).toEqual([]);
    expect(
      linesOf(root).some((line) => {
        return line.steps?.length === 2;
      }),
    ).toBe(true);
  });

  test('only what is given changes, and an empty value clears a field', () => {
    const root = project();
    const id = open(root, '--why', 'w', '--context', 'c', '--due', '2026-12-01', '--app', 'web');

    set(root, id, '--title', 'New title', '--app', 'api', '--ref', 'TRK-1');
    expect(lastOf(root)).toMatchObject({
      summary: 'New title',
      why: 'w',
      context: 'c',
      due: '2026-12-01',
      apps: ['web', 'api'],
      ref: 'TRK-1',
    });
    set(root, id, '--why', '', '--due', '', '--app', '', '--context', '');

    const last = lastOf(root);

    expect([last?.why, last?.due, last?.apps, last?.context]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(last?.ref).toBe('TRK-1');
    expect(set(root, id, '--title', '').code).toBe(2);
  });

  test.each([
    ['--context', 700, 600],
    ['--next', 201, 200],
    ['--why', 201, 200],
    ['--title', 201, 200],
    ['--step', 201, 200],
  ])('%s of %p characters is refused with both numbers, by set and by add', (flag, length, max) => {
    const root = project();
    const id = open(root);
    const count = linesOf(root).length;
    const result = set(root, id, flag, 'x'.repeat(length));

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(String(max));
    expect(result.stderr).toContain(String(length));

    const title = flag === '--title' ? [] : ['--title', 't'];
    const added = run({ root, args: ['flow', 'add', ...title, flag, 'x'.repeat(length)] });

    expect(added.code).toBe(2);
    expect(linesOf(root)).toHaveLength(count);
  });

  test('a wrong state, a flow that is not there and no change are refused with a command', () => {
    const root = project();
    const id = open(root);

    expect(set(root, id, 'running').stderr).toContain('todo, doing, waiting, ask, done, dropped');
    expect(set(root, 'VULZ-ACME-99', 'doing').stderr).toContain(`Recent flows: ${id}`);
    expect(set(root, id).stderr).toContain(`flow set ${id} doing`);
  });

  test('a question or an answer on a flow goes through flow set', () => {
    const root = project();
    const id = open(root);
    const result = run({
      root,
      args: ['event', 'add', '--type', 'needs-owner', '--flow', id, '--summary', 'A?'],
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(`flow set ${id} ask --next`);
    expect(
      run({ root, args: ['event', 'add', '--type', 'needs-owner', '--summary', 'A?'] }).code,
    ).toBe(0);
  });
});
