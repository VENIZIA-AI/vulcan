import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, FlowState, FlowStateRules, FlowStates, VulzLogger } from '../../events/index.ts';
import type { TFlowState } from '../../events/index.ts';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const FLOW = 'VULZ-ACME-1';

const ACTOR = 'pnt-vulcan-1';

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const PASS: TFlowState[] = ['doing', 'ask'];

const REFUSE: TFlowState[] = ['todo', 'waiting', 'done', 'dropped'];

const project = (manifest?: string): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json':
        manifest ?? JSON.stringify({ project: { key: 'ACME' }, events: { log: true } }),
    },
  });
};

const add = (opts: {
  root: string;
  state?: TFlowState;
  kind?: 'flow' | 'deploy' | 'commit';
  flow?: string;
  session?: string;
  ago?: number;
}) => {
  const now = Date.now() - (opts.ago ?? 60_000);

  VulzLogger.commit({
    source: 'cli',
    root: opts.root,
    events: [
      EventLog.build({
        type: opts.kind ?? 'flow',
        summary: 'Sign in',
        actor: ACTOR,
        source: 'cli',
        flowId: opts.flow ?? FLOW,
        session: opts.session ?? SESSION,
        now,
        ...(opts.state === undefined
          ? {}
          : { said: { state: opts.state, by: ACTOR, at: new Date(now).toISOString() } }),
      }),
    ],
  });
};

const inspect = (
  root: string,
  command = 'git commit -m x',
  sessionId: string | undefined = SESSION,
) => {
  return FlowGuard.inspect({
    root,
    command,
    cwd: root,
    ...(sessionId === undefined ? {} : { sessionId }),
    env: { VULCAN_ACTOR: ACTOR },
    isOver: FlowState.isOver,
  });
};

describe('V-P02-002 with a stated state', () => {
  test('every state is covered', () => {
    expect([...PASS, ...REFUSE].sort()).toEqual([...FlowStates.values()].sort());
  });

  test.each(PASS)('%s passes a commit and a pull request, also after a deploy', (state) => {
    const root = project();

    add({ root, state });
    add({ root, kind: 'deploy', ago: 1000 });
    expect(inspect(root)).toEqual([]);
    expect(inspect(root, 'gh pr create --base develop')).toEqual([]);
    expect(inspect(root, 'git commit -m x', undefined)).toEqual([]);
  });

  test.each(REFUSE)('%s refuses, also after a later commit, and says how to go on', (state) => {
    const root = project();

    add({ root, state });
    add({ root, kind: 'commit', ago: 1000 });

    const [hit] = inspect(root);

    expect(hit?.decision).toBe('deny');
    expect(hit?.rule).toBe('V-P02-002');
    // A flow that is over is not offered as a ready command to state `doing` on.
    const named = FlowStateRules.OF[state].isClosed ? '<id>' : FLOW;

    expect(hit?.fix).toContain(`bun node_modules/.bin/vulcan flow set ${named} doing`);
    expect(hit?.fix).toContain('not just to get a commit through');
    expect(inspect(root, 'git commit -m x', undefined)).toHaveLength(1);
  });

  test.each(REFUSE)('%s: every exception holds as before', (state) => {
    const root = project();

    add({ root, state });

    for (const command of [
      `git commit -m "Flow: ${FLOW} x"`,
      'git commit --amend --no-edit',
      'git -C ../x commit -m x',
      'cd ../x && git commit -m x',
      'gh pr create --repo a/b',
      'git status',
      'git push origin x',
    ]) {
      expect(inspect(root, command)).toEqual([]);
    }

    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/develop\n');
    writeFileSync(join(root, '.git/MERGE_HEAD'), 'abc\n');
    expect(inspect(root)).toEqual([]);

    const branch = project();

    add({ root: branch, state });
    mkdirSync(join(branch, '.git'));
    writeFileSync(join(branch, '.git/HEAD'), `ref: refs/heads/feature/${FLOW}-x\n`);
    expect(inspect(branch)).toEqual([]);
  });

  test('log off, no project key and an unknown name still mean no rule', () => {
    const manifests = [
      JSON.stringify({ project: { key: 'ACME' }, events: { log: false } }),
      JSON.stringify({ events: { log: true } }),
    ];

    for (const manifest of manifests) {
      const root = project();

      add({ root, state: 'done' });
      writeFileSync(join(root, '.agents/local/vulcan.manifest.json'), manifest);
      expect(inspect(root)).toEqual([]);
    }

    expect(
      FlowGuard.inspect({
        root: project(),
        command: 'git commit -m x',
        cwd: undefined,
        env: {},
        isOver: FlowState.isOver,
      }),
    ).toEqual([]);
  });

  test('another flow of the session in doing passes while the newest is todo', () => {
    const root = project();

    add({ root, state: 'doing', ago: 9000 });
    add({ root, state: 'todo', flow: 'VULZ-ACME-2', ago: 1000 });
    expect(inspect(root)).toEqual([]);
  });

  test('the search stops after five flows that do not pass', () => {
    const root = project();

    add({ root, state: 'doing', ago: 90_000 });

    for (let number = 2; number <= 6; number++) {
      add({ root, state: 'todo', flow: `VULZ-ACME-${number}`, ago: 9000 - number });
    }

    expect(inspect(root)).toHaveLength(1);
  });

  test('a line without a state, as an older release writes it, does not reopen a done flow', () => {
    const root = project();

    add({ root, state: 'done', ago: 9000 });
    add({ root, ago: 1000 });
    expect(inspect(root)).toHaveLength(1);
  });

  test('with no flow of its own the refusal names no id', () => {
    const [hit] = inspect(project());

    expect(hit?.fix).toContain('flow set <id> doing');
  });

  test('a flow with nothing stated is judged as before', () => {
    const root = project();

    add({ root, ago: 9000 });
    expect(inspect(root)).toEqual([]);
    add({ root, kind: 'deploy', ago: 1000 });
    expect(inspect(root)).toHaveLength(1);
  });
});
