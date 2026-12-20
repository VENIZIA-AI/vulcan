import { Spawn } from '@venizia/dev-configs/testing';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventStore, FlowState, VulzLogger } from '../../events/index.ts';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import { wire } from '../events/wire.helper.ts';
import { CLAUDE_GUARD_COMMAND, quiet } from '../helpers/claude-guard.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const FLOW = 'VULZ-ACME-1';

const ACTOR = 'pnt-vulcan-1';

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const project = (opts: { log?: boolean; manifest?: string } = {}): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json':
        opts.manifest ??
        JSON.stringify({ project: { key: 'ACME' }, events: { log: opts.log ?? true } }),
    },
  });
};

const addLine = (opts: {
  root: string;
  kind: 'flow' | 'deploy';
  session?: string;
  at?: number;
}) => {
  return VulzLogger.commit({
    source: 'cli',
    root: opts.root,
    events: [
      EventLog.build({
        type: opts.kind,
        summary: 'Sign in',
        actor: ACTOR,
        source: 'cli',
        flowId: FLOW,
        session: opts.session ?? SESSION,
        ...(opts.at === undefined ? {} : { now: opts.at }),
      }),
    ],
  });
};

const inspect = (opts: { root: string; command: string }) => {
  return FlowGuard.inspect({
    root: opts.root,
    command: opts.command,
    cwd: opts.root,
    sessionId: SESSION,
    env: { VULCAN_ACTOR: ACTOR },
    isOver: FlowState.isOver,
  });
};

describe('FlowGuard: a commit or a pull request needs a flow, in a project that logs events', () => {
  test.each([
    'git commit -m "x"',
    'git commit -a -m "x"',
    'git add . && git commit -m "x"',
    'gh pr create --base develop --title t',
    'glab mr create',
  ])('%s with no flow is refused with the command that makes one', (command) => {
    const root = project();
    const [hit] = inspect({ root, command });

    expect(hit?.decision).toBe('deny');
    expect(hit?.rule).toBe('V-P02-002');
    expect(hit?.fix).toContain('bun node_modules/.bin/vulcan flow add --title');
    expect(hit?.fix).toContain('name the branch with its id');
    expect(hit?.fix).not.toContain('Flow:');
  });

  test.each([
    'git status',
    'git log --grep commit',
    'git commit --dry-run',
    'git push origin x',
    'gh pr view 5',
    'gh pr merge 5 --squash',
    'ls',
  ])('%s is not asked about', (command) => {
    expect(inspect({ root: project(), command })).toEqual([]);
  });

  test('a project that logs events but has no project.key cannot make a flow, so it is not refused', () => {
    const root = project({ manifest: JSON.stringify({ events: { log: true } }) });

    expect(inspect({ root, command: 'git commit -m x' })).toEqual([]);
  });

  test('with events.log off, or no manifest, the rule does not exist', () => {
    expect(inspect({ root: project({ log: false }), command: 'git commit -m x' })).toEqual([]);
    expect(
      inspect({ root: project({ manifest: '{ not json' }), command: 'git commit -m x' }),
    ).toEqual([]);
  });

  test('the branch, a flow id in the command, or a flow this session has open resolve it', () => {
    const branch = project();

    mkdirSync(join(branch, '.git'));
    writeFileSync(join(branch, '.git/HEAD'), `ref: refs/heads/feature/${FLOW}-sign-in\n`);
    expect(inspect({ root: branch, command: 'git commit -m x' })).toEqual([]);

    expect(
      inspect({ root: project(), command: `git commit -m "Flow: ${FLOW} fix the thing"` }),
    ).toEqual([]);
    expect(
      inspect({
        root: project(),
        command: `git commit -F - <<'EOF'\nfix the thing\n\nFlow: ${FLOW}\nEOF`,
      }),
    ).toEqual([]);

    const session = project();

    addLine({ root: session, kind: 'flow' });
    expect(inspect({ root: session, command: 'gh pr create --base develop' })).toEqual([]);
  });

  test('the flow of another session with the same name, and a flow that is over, do not resolve it', () => {
    const other = project();

    addLine({ root: other, kind: 'flow', session: 'another-session' });
    expect(inspect({ root: other, command: 'git commit -m x' })).toHaveLength(1);

    const over = project();

    addLine({ root: over, kind: 'flow', at: Date.now() - 2000 });
    addLine({ root: over, kind: 'deploy', at: Date.now() - 1000 });
    expect(inspect({ root: over, command: 'git commit -m x' })).toHaveLength(1);
  });

  test('a flow older than the three days of the window does not resolve it', () => {
    const root = project();

    addLine({ root, kind: 'flow', at: Date.now() - 4 * 24 * 60 * 60 * 1000 });
    expect(inspect({ root, command: 'git commit -m x' })).toHaveLength(1);
  });
});

describe('FlowGuard: the folder a commit works in decides, not the words of the line', () => {
  const place = (): string => {
    const root = project();

    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'nested/.git'), { recursive: true });
    mkdirSync(join(root, 'linked'));
    writeFileSync(join(root, 'linked/.git'), 'gitdir: ../elsewhere\n');

    return root;
  };

  test.each([
    'git -C . commit -m x',
    'git -C src commit -m x',
    'git -C src -C .. commit -m x',
    'git -C. commit -m x',
    'git -Csrc commit -m x',
    'git -C nested --git-dir=../.git commit -m x',
    '(cd nested); git commit -m x',
    'cd nested && cd .. && git commit -m x',
    'git --work-tree=. commit -m x',
    'git --work-tree . commit -m x',
    'git --work-tree=nested commit -m x',
    'git --work-tree=../other commit -m x',
    'git --work-tree=$TREE commit -m x',
    'git --work-tree=~/x commit -m x',
    'git --git-dir=.git --work-tree=../other commit -m x',
    'git --git-dir=.git --work-tree=$TREE commit -m x',
    'git --git-dir=.git commit -m x',
    'git --git-dir .git commit -m x',
    'cd . && git commit -m x',
    'cd src && git commit -m x',
  ])('%s works in this project and is judged', (command) => {
    const [hit] = inspect({ root: place(), command });

    expect(hit?.rule).toBe('V-P02-002');
  });

  test.each([
    'git -C nested commit -m x',
    'git --git-dir=nested/.git commit -m x',
    'git --git-dir=../other/.git --work-tree=. commit -m x',
    'cd nested && git commit -m x',
    'git -C ../elsewhere commit -m x',
    'git -C linked commit -m x',
    'git -C nested -C . commit -m x',
    'git -C . --git-dir=nested/.git commit -m x',
    'git -C../elsewhere commit -m x',
    '(cd nested && git commit -m x)',
    'cd nested && echo hi | git commit -m x',
  ])('%s works in another repository and is not judged', (command) => {
    expect(inspect({ root: place(), command })).toEqual([]);
  });

  test.each([
    'git -C $DIR commit -m x',
    'git -C ~/work commit -m x',
    'cd - && git commit -m x',
    'git --git-dir=$DIR/.git commit -m x',
    'git --git-dir=elsewhere commit -m x',
    'git -C "$DIR" commit -m x',
  ])('%s cannot be told from the line and is not judged', (command) => {
    expect(inspect({ root: place(), command })).toEqual([]);
  });

  test.each([
    'git commit -m "--work-tree=/x"',
    'git commit -m "-C ../ignis"',
    'git commit -m "git --git-dir=/x/.git"',
    'git commit -m x -C HEAD',
    'git commit -m "GIT_DIR=x"',
    'echo GIT_DIR=x && git commit -m x',
    'GIT_DIR=elsewhere git commit -m x',
  ])('%s has the words only after the subcommand and is judged', (command) => {
    const [hit] = inspect({ root: place(), command });

    expect(hit?.rule).toBe('V-P02-002');
  });
});

describe('FlowGuard: what is not asked about, and what fails open', () => {
  test('an id-like word that is not "Flow: <id>" does not resolve it, and the fix says to name an existing flow first', () => {
    const [hit] = inspect({ root: project(), command: 'git commit -m "fix F-35 gear"' });

    expect(hit?.decision).toBe('deny');
    expect(
      hit?.fix?.startsWith('if this work already has a flow, name the branch with its id'),
    ).toBe(true);
    expect(hit?.fix).toContain("--title '<what this work is>'");
  });

  test.each([
    'git -C ../ignis commit -m x',
    'git --git-dir=../ignis/.git commit -m x',
    'git --git-dir=../ignis/.git --work-tree=. commit -m x',
    'cd ../ignis && git commit -m x',
    'gh -R a/b pr create --base develop',
    'gh pr create --repo a/b --base develop',
    'git commit --amend --no-edit',
  ])('%s is not judged by this repository', (command) => {
    expect(inspect({ root: project(), command })).toEqual([]);
  });

  test('a commit that concludes a merge is not asked about', () => {
    const root = project();

    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/develop\n');
    expect(inspect({ root, command: 'git commit -m x' })).toHaveLength(1);
    writeFileSync(join(root, '.git/MERGE_HEAD'), 'abc\n');
    expect(inspect({ root, command: 'git commit -m x' })).toEqual([]);
  });

  test('a session id with no VULCAN_ACTOR names the session, and its own flow resolves it', () => {
    const root = project();

    const ask = () => {
      return FlowGuard.inspect({
        root,
        command: 'git commit -m x',
        cwd: root,
        sessionId: SESSION,
        env: {},
        isOver: FlowState.isOver,
      });
    };

    expect(ask()).toHaveLength(1);
    addLine({ root, kind: 'flow' });
    expect(ask()).toEqual([]);
  });

  test('a session whose name is not known is not refused', () => {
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

  test('a log that cannot be read is no refusal', () => {
    const root = project();

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(EventStore.fileOf({ root }), 'not a database');
    expect(inspect({ root, command: 'git commit -m x' })).toEqual([]);
  });
});

describe('FlowGuard: the refusal says where it looked', () => {
  test('a session id looks for this session, a hook without one for the actor name', () => {
    const root = project();

    const messageOf = (sessionId?: string) => {
      return FlowGuard.inspect({
        root,
        command: 'git commit -m x',
        cwd: root,
        ...(sessionId === undefined ? {} : { sessionId }),
        env: { VULCAN_ACTOR: ACTOR },
        isOver: FlowState.isOver,
      })[0]?.message;
    };

    expect(messageOf(SESSION)).toContain('this session has no open flow');
    expect(messageOf()).toContain(`the actor name '${ACTOR}' has no open flow`);
  });
});

describe('the git guard script holds the rule', () => {
  const run = (opts: { root: string; command: string; env?: Record<string, string> }) => {
    return Spawn.syncBounded({
      cmd: CLAUDE_GUARD_COMMAND,
      cwd: opts.root,
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: opts.root,
        VULCAN_ACTOR: ACTOR,
        ...opts.env,
      },
      stdin: new TextEncoder().encode(
        JSON.stringify(
          wire({
            hookEventName: 'PreToolUse',
            toolName: 'Bash',
            sessionId: SESSION,
            cwd: opts.root,
            toolInput: { command: opts.command },
          }),
        ),
      ),
      stdout: 'pipe',
      stderr: 'pipe',
    });
  };

  test('a commit with no flow is denied with the rule, the reason and the command', () => {
    const root = project();
    const child = run({ root, command: 'git commit -m "x"' });
    const out = JSON.parse(child.stdout.toString());

    expect(child.exitCode).toBe(0);
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('V-P02-002');
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('flow add');
  });

  test('with a flow, with the log off and for a command that is not a commit it prints nothing', () => {
    const open = project();

    addLine({ root: open, kind: 'flow' });
    expect(
      quiet({ stdout: run({ root: open, command: 'git commit -m "x"' }).stdout.toString() }),
    ).toBe('');
    expect(
      quiet({
        stdout: run({
          root: project({ log: false }),
          command: 'git commit -m "x"',
        }).stdout.toString(),
      }),
    ).toBe('');
    expect(
      quiet({ stdout: run({ root: project(), command: 'git status' }).stdout.toString() }),
    ).toBe('');
    expect(quiet({ stdout: run({ root: project(), command: 'ls' }).stdout.toString() })).toBe('');
  });

  test('a commit in another repository, an amend and a heredoc message with the flow print nothing', () => {
    const root = project();

    expect(
      quiet({ stdout: run({ root, command: 'git -C ../x commit -m "x"' }).stdout.toString() }),
    ).toBe('');
    expect(
      quiet({ stdout: run({ root, command: 'git commit --amend --no-edit' }).stdout.toString() }),
    ).toBe('');
    expect(
      quiet({
        stdout: run({
          root,
          command: `git commit -F - <<'EOF'\nx\n\nFlow: ${FLOW}\nEOF`,
        }).stdout.toString(),
      }),
    ).toBe('');
  });

  test('VULCAN_GUARDS=off lets it through', () => {
    const child = run({
      root: project(),
      command: 'git commit -m "x"',
      env: { VULCAN_GUARDS: 'off' },
    });

    expect(quiet({ stdout: child.stdout.toString() })).toBe('');
  });
});

describe('FlowGuard and the temporary flow id', () => {
  const branched = (branch: string): string => {
    const root = project();

    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/${branch}\n`);

    return root;
  };

  test('a branch or a Flow: line with VULZ-<key>-T and eight characters names a flow', () => {
    expect(
      inspect({
        root: branched('feature/VULZ-ACME-TABCDEFGH-sign-in'),
        command: 'git commit -m x',
      }),
    ).toEqual([]);
    expect(
      inspect({ root: project(), command: 'git commit -m "x" -m "Flow: VULZ-ACME-TABCDEFGH"' }),
    ).toEqual([]);
  });

  test.each([
    'feature/VULZ-ACME-TABCDEFG-x',
    'feature/VULZ-ACME-TABCDEFGHI-x',
    'feature/VULZ-ACME-Tabcdefgh-x',
    'feature/VULZ-ACME-TABCDEFG1-x',
    'feature/VULZ-ACME-ABCDEFGH-x',
  ])('%s names no flow', (branch) => {
    const [hit] = inspect({ root: branched(branch), command: 'git commit -m x' });

    expect(hit?.rule).toBe('V-P02-002');
  });
});
