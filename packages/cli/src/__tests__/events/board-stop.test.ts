import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Spawn } from '@venizia/dev-configs/testing';
import { GitActivity } from '../../hooks/git-activity.ts';
import type { TGitActivity } from '../../events/index.ts';
import {
  BoardStop,
  EventHook,
  EventLog,
  EventStore,
  FlowState,
  VulzLogger,
} from '../../events/index.ts';
import type { IEvent } from '../../events/index.ts';
import { SessionMark } from '../../events/session-mark.ts';
import { EventConstants } from '../../events/common/index.ts';
import { git as inRepo, initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const T0 = Date.parse('2026-11-23T09:00:00Z');

const MINUTE = 60 * 1000;

const FLOW = 'VULZ-ACME-1';

const ACTOR = 'pnt-vulcan-1';

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

const HOOKS = join(import.meta.dir, '..', '..', '..', 'base', 'hooks');

const project = (opts: { log?: boolean } = {}): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: opts.log ?? true },
      }),
    },
  });
};

const write = (opts: { root: string; event: IEvent }): void => {
  VulzLogger.commit({ source: 'cli', root: opts.root, events: [opts.event] });
};

/** Every mark row of the project, as the database holds it; none when it has no database. */
const marksOf = (root: string): { folder: string; actor: string }[] => {
  if (!EventStore.exists({ root })) {
    return [];
  }

  using db = new Database(EventStore.fileOf({ root }), { readonly: true });

  return db
    .query<{ folder: string; actor: string }, []>(
      'SELECT folder, actor FROM session_mark ORDER BY folder, actor',
    )
    .all();
};

const flowLine = (opts: {
  root: string;
  at: number;
  steps?: { text: string; done: boolean }[];
}): void => {
  return write({
    root: opts.root,
    event: EventLog.build({
      type: 'flow',
      summary: 'Sign in',
      actor: ACTOR,
      source: 'cli',
      flowId: FLOW,
      session: SESSION,
      steps: opts.steps ?? [
        { text: 'Token', done: true },
        { text: 'Refresh', done: false },
      ],
      now: opts.at,
    }),
  });
};

const line = (opts: {
  root: string;
  type: 'commit' | 'pr' | 'deploy';
  summary: string;
  at: number;
  actor?: string;
}): void => {
  return write({
    root: opts.root,
    event: EventLog.build({
      type: opts.type,
      summary: opts.summary,
      actor: opts.actor ?? ACTOR,
      source: 'claude-hook',
      flowId: FLOW,
      now: opts.at,
    }),
  });
};

const editCall = (opts: {
  root: string;
  actor?: string;
  session?: string;
  at: number;
  tool?: string;
  result?: Record<string, unknown>;
}) => {
  return EventHook.run({
    root: opts.root,
    input: wire({
      hookEventName: 'PostToolUse',
      toolName: opts.tool ?? 'Edit',
      sessionId: opts.session ?? SESSION,
      cwd: opts.root,
      toolInput: {
        filePath: join(opts.root, 'a.txt'),
        oldString: 'secret one',
        newString: 'secret two',
      },
      ...(opts.result === undefined ? {} : { toolResponse: opts.result }),
    }),
    env: { VULCAN_ACTOR: opts.actor ?? ACTOR },
    now: opts.at,
  });
};

const stop = (opts: {
  root: string;
  active?: boolean;
  actor?: string;
  session?: string;
  now?: number;
}) => {
  return BoardStop.decide({
    root: opts.root,
    input: wire({
      hookEventName: 'Stop',
      sessionId: opts.session ?? SESSION,
      cwd: opts.root,
      stopHookActive: opts.active ?? false,
    }),
    env: { VULCAN_ACTOR: opts.actor ?? ACTOR },
    isOver: FlowState.isClosed,
    now: opts.now ?? T0 + 60_000,
  });
};

describe('the Stop hook decides', () => {
  test('a quiet turn, and a turn after the flow line, end', () => {
    const root = project();

    flowLine({ root, at: T0 });
    expect(stop({ root })).toBeUndefined();
    line({ root, type: 'commit', summary: 'commit', at: T0 + 1000 });
    flowLine({ root, at: T0 + 2000 });
    expect(stop({ root })).toBeUndefined();
  });

  test('a late edit holds the turn with the exact command', () => {
    const root = project();

    flowLine({ root, at: T0 });
    editCall({ root, at: T0 + 31 * MINUTE });

    const held = stop({ root, now: T0 + 32 * MINUTE });

    expect(held?.decision).toBe('block');
    expect(held?.reason).toBe(
      `The board has not heard from this work on ${FLOW}: say where it is, for example bun node_modules/.bin/vulcan flow set '${FLOW}' doing --next '<what is done, what comes next>' (states: todo, doing, waiting, ask, done, dropped)`,
    );
    expect(held?.reason).not.toContain('--done');
  });

  test('an edit within 30 minutes of the last flow update does not hold, one after 31 minutes does', () => {
    const soon = project();

    flowLine({ root: soon, at: T0 });
    editCall({ root: soon, at: T0 + 10 * MINUTE });
    expect(stop({ root: soon, now: T0 + 11 * MINUTE })).toBeUndefined();

    const late = project();

    flowLine({ root: late, at: T0 });
    editCall({ root: late, at: T0 + 31 * MINUTE });
    expect(stop({ root: late, now: T0 + 32 * MINUTE })?.decision).toBe('block');
  });

  test('never twice in a turn, never with the log off, never for another actor or an unknown one; a flow that is over is not asked for its state', () => {
    const now = T0 + 32 * MINUTE;

    const edited = (): string => {
      const root = project();

      flowLine({ root, at: T0 });
      editCall({ root, at: T0 + 31 * MINUTE });

      return root;
    };

    const root = edited();

    expect(stop({ root, active: true, now })).toBeUndefined();
    expect(stop({ root, actor: 'someone-else', session: 'another-session', now })).toBeUndefined();
    // A mark exists for the unknown actor, so only the actor rule can keep it quiet.
    SessionMark.write({
      root,
      folder: EventConstants.OWN_EDIT_DIR,
      actor: EventConstants.UNKNOWN_ACTOR,
      now: T0 + 31 * MINUTE,
    });
    expect(
      BoardStop.decide({
        root,
        input: wire({ hookEventName: 'Stop', cwd: root }),
        env: {},
        isOver: FlowState.isClosed,
        now,
      }),
    ).toBeUndefined();
    expect(stop({ root, now })?.decision).toBe('block');
    expect(stop({ root, now: now + MINUTE })).toBeUndefined();

    const off = edited();

    writeFileSync(
      join(off, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({ project: { key: 'ACME' }, events: { log: false } }),
    );
    expect(stop({ root: off, now })).toBeUndefined();

    const over = edited();

    line({ root: over, type: 'deploy', summary: 'live', at: T0 + 2000 });

    const reason = stop({ root: over, now })?.reason;

    expect(reason).toContain('no open flow was found');
    expect(reason).not.toContain('has not heard from this work');
  });

  test('no flow and no edit, and a broken input, end the turn without throwing', () => {
    const none = project();

    line({ root: none, type: 'commit', summary: 'commit', at: T0 + 1000 });
    expect(stop({ root: none })).toBeUndefined();
    expect(
      BoardStop.decide({ root: none, input: 'x', env: {}, isOver: FlowState.isOver }),
    ).toBeUndefined();
  });
});

describe('an edit counts only when an edit tool of this session ran', () => {
  test('another session that edits files of the flow does not hold this one', () => {
    const root = project();

    flowLine({ root, at: T0 });
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/feature/${FLOW}-sign-in\n`);
    editCall({ root, actor: 'assistant-1', session: 'another-session', at: T0 + 31 * MINUTE });

    const now = T0 + 32 * MINUTE;

    expect(stop({ root, now })).toBeUndefined();
    expect(stop({ root, actor: 'assistant-1', session: 'another-session', now })?.decision).toBe(
      'block',
    );
  });

  test('an edit of this session with no step after it holds once; a step line after it does not hold', () => {
    const root = project();

    flowLine({ root, at: T0 });
    editCall({ root, at: T0 + 31 * MINUTE });
    expect(stop({ root, active: true, now: T0 + 32 * MINUTE })).toBeUndefined();
    expect(stop({ root, now: T0 + 32 * MINUTE })?.decision).toBe('block');
    expect(stop({ root, now: T0 + 32 * MINUTE })).toBeUndefined();

    const stepped = project();

    flowLine({ root: stepped, at: T0 });
    editCall({ root: stepped, at: T0 + 31 * MINUTE });
    flowLine({ root: stepped, at: T0 + 33 * MINUTE });
    expect(stop({ root: stepped, now: T0 + 34 * MINUTE })).toBeUndefined();
  });

  test('no mark, or a mark older than the flow line, does not hold', () => {
    const none = project();

    flowLine({ root: none, at: T0 });
    expect(stop({ root: none })).toBeUndefined();

    const older = project();

    editCall({ root: older, at: T0 - 1000 });
    flowLine({ root: older, at: T0 });
    expect(stop({ root: older })).toBeUndefined();
  });

  test('every edit tool marks the session in the database, and logs no line and no path', () => {
    for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
      const root = project();

      expect(editCall({ root, tool, at: T0 })).toBeUndefined();
      expect(SessionMark.read({ root, folder: EventConstants.OWN_EDIT_DIR, actor: SESSION })).toBe(
        T0,
      );
      expect(marksOf(root)).toEqual([{ folder: EventConstants.OWN_EDIT_DIR, actor: SESSION }]);
      expect(EventStore.readAll({ root }).events).toHaveLength(0);
    }
  });

  test('a failed call, an unknown actor and the log off mark nothing', () => {
    const root = project();

    editCall({ root, at: T0, result: { success: false } });
    expect(
      SessionMark.read({ root, folder: EventConstants.OWN_EDIT_DIR, actor: SESSION }),
    ).toBeUndefined();
    expect(marksOf(root)).toEqual([]);
    EventHook.run({
      root,
      input: wire({ hookEventName: 'PostToolUse', toolName: 'Edit', cwd: root }),
      env: {},
      now: T0,
    });
    expect(marksOf(root)).toEqual([]);

    const off = project({ log: false });

    editCall({ root: off, at: T0 });
    expect(marksOf(off)).toEqual([]);
  });
});

describe('the reminder is remembered', () => {
  test('once reminded, the session is left alone until an edit more than 30 minutes after the reminder', () => {
    const root = project();

    flowLine({ root, at: T0 });
    editCall({ root, at: T0 + 31 * MINUTE });
    expect(stop({ root, now: T0 + 32 * MINUTE })?.decision).toBe('block');
    expect(stop({ root, now: T0 + 33 * MINUTE })).toBeUndefined();
    editCall({ root, at: T0 + 50 * MINUTE });
    expect(stop({ root, now: T0 + 51 * MINUTE })).toBeUndefined();
    editCall({ root, at: T0 + 63 * MINUTE });
    expect(stop({ root, now: T0 + 64 * MINUTE })?.decision).toBe('block');
  });

  test('only a flow line says where the work is: a usage or a commit line does not reset the time', () => {
    const root = project();

    flowLine({ root, at: T0 });
    write({
      root,
      event: EventLog.build({
        type: 'usage',
        summary: 'tokens',
        actor: ACTOR,
        source: 'claude-hook',
        flowId: FLOW,
        now: T0 + 35 * MINUTE,
      }),
    });
    line({ root, type: 'commit', summary: 'commit', at: T0 + 36 * MINUTE });
    editCall({ root, at: T0 + 40 * MINUTE });
    expect(stop({ root, now: T0 + 41 * MINUTE })?.decision).toBe('block');

    const said = project();

    flowLine({ root: said, at: T0 });
    flowLine({ root: said, at: T0 + 35 * MINUTE });
    editCall({ root: said, at: T0 + 40 * MINUTE });
    expect(stop({ root: said, now: T0 + 41 * MINUTE })).toBeUndefined();
  });

  test('the reminder is a mark named by the session, and old ones are removed when a new one is written', () => {
    const root = project();

    SessionMark.write({ root, folder: EventConstants.REMINDER_DIR, actor: 'old-actor', now: 1 });
    flowLine({ root, at: T0 });
    editCall({ root, at: T0 + 31 * MINUTE });
    expect(stop({ root, now: T0 + 32 * MINUTE })?.decision).toBe('block');
    expect(SessionMark.read({ root, folder: EventConstants.REMINDER_DIR, actor: SESSION })).toBe(
      T0 + 32 * MINUTE,
    );
    expect(
      SessionMark.read({ root, folder: EventConstants.REMINDER_DIR, actor: 'old-actor' }),
    ).toBeUndefined();
  });
});

describe('GitActivity.classify', () => {
  test.each<[string, TGitActivity]>([
    ['git commit -m "x"', 'commit'],
    ['git -C sub commit --amend', 'commit'],
    ['cd x && git add . && git commit -m "x"', 'commit'],
    ['gh pr create --base develop --title t', 'pr-open'],
    ['gh -R a/b pr create', 'pr-open'],
    ['glab mr create', 'pr-open'],
    ['gh pr merge 5 --squash', 'pr-merge'],
    ['glab mr merge 5', 'pr-merge'],
  ])('%s is %s', (command, type) => {
    expect(GitActivity.classify({ command })).toBe(type);
  });

  test.each([
    'git status',
    'git log --grep commit',
    'git commit --dry-run',
    'git commit --help',
    'gh pr view 5',
    'gh pr create --help',
    'gh pr merge 5 --auto',
    'gh pr merge 5 --squash --auto',
    'glab mr merge 5 --when-pipeline-succeeds',
    'echo git commit',
    'ls',
  ])('%s is nothing', (command) => {
    expect(GitActivity.classify({ command })).toBeUndefined();
  });
});

describe('the Bash line of the event hook', () => {
  const bash = (opts: {
    root: string;
    activity?: TGitActivity;
    env?: Record<string, string>;
    result?: Record<string, unknown>;
  }) => {
    return EventHook.run({
      root: opts.root,
      input: wire({
        hookEventName: 'PostToolUse',
        toolName: 'Bash',
        sessionId: 'abcdef12-3456-7890-abcd-ef1234567890',
        cwd: opts.root,
        toolInput: { command: 'git commit -m "a secret message"' },
        ...(opts.result === undefined ? {} : { toolResponse: opts.result }),
      }),
      env: { VULCAN_ACTOR: ACTOR, ...opts.env },
      isOver: FlowState.isClosed,
      ...(opts.activity === undefined ? {} : { activity: opts.activity }),
    });
  };

  test('a commit, a pull request and a merge are lines with fixed labels on the flow the session last opened', () => {
    const root = project();

    flowLine({ root, at: Date.now() });

    const commit = bash({ root, activity: 'commit' });
    const opened = bash({ root, activity: 'pr-open' });
    const merged = bash({ root, activity: 'pr-merge' });

    expect([commit?.type, commit?.summary, commit?.flowId]).toEqual(['commit', 'commit', FLOW]);
    expect([opened?.type, opened?.summary]).toEqual(['pr', 'pull request opened']);
    expect([merged?.type, merged?.summary]).toEqual(['pr', 'pull request merge']);
    expect(JSON.stringify([commit, opened, merged])).not.toContain('secret');
  });

  test('a commit made through the hook says its subject: the first line, never the body', () => {
    const root = project();

    initRepo({ cwd: root });
    flowLine({ root, at: Date.now() });
    inRepo({
      cwd: root,
      args: ['commit', '--quiet', '--allow-empty', '-m', 'fix the parser', '-m', 'a secret body'],
    });

    const commit = bash({ root, activity: 'commit' });

    expect(commit?.summary).toBe('fix the parser');
    expect(JSON.stringify(commit)).not.toContain('secret');
    expect(commit?.ref).toBe(inRepo({ cwd: root, args: ['rev-parse', 'HEAD'] }));
  });

  test('a commit that git has packed has no readable subject without git: the line keeps the fixed label and its sha', () => {
    const root = project();

    initRepo({ cwd: root });
    flowLine({ root, at: Date.now() });
    inRepo({ cwd: root, args: ['commit', '--quiet', '--allow-empty', '-m', 'packed away'] });
    inRepo({ cwd: root, args: ['gc', '--quiet'] });

    const commit = bash({ root, activity: 'commit' });

    expect(commit?.summary).toBe('commit');
    expect(commit?.ref).toBe(inRepo({ cwd: root, args: ['rev-parse', 'HEAD'] }));
  });

  test('a failed or interrupted call, and a flow that is over, write nothing', () => {
    const root = project();

    flowLine({ root, at: Date.now() });
    expect(bash({ root, activity: 'commit', result: { interrupted: true } })).toBeUndefined();
    expect(bash({ root, activity: 'commit', result: { exitCode: 1 } })).toBeUndefined();
    expect(bash({ root, activity: 'commit', result: { success: false } })).toBeUndefined();
    expect(
      bash({ root, activity: 'commit', result: { stdout: 'ok', interrupted: false } }),
    ).toBeDefined();

    // The branch names the flow, and it is over: nothing is written on it. With no branch, the search skips it and the line has no flow.
    line({ root, type: 'deploy', summary: 'live', at: Date.now() + 5000 });
    expect(bash({ root, activity: 'commit' })?.flowId).toBeUndefined();
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/feature/${FLOW}-sign-in\n`);
    expect(bash({ root, activity: 'commit' })).toBeUndefined();
  });

  test('a call with no class writes nothing, and with no flow the line is kept without one', () => {
    const root = project();

    expect(bash({ root })).toBeUndefined();
    expect(bash({ root, activity: 'commit' })?.flowId).toBeUndefined();
  });
});

describe('the scripts', () => {
  const run = (opts: { script: string; root: string; input: unknown }) => {
    return Spawn.syncBounded({
      cmd: [process.execPath, join(HOOKS, opts.script)],
      cwd: opts.root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, VULCAN_ACTOR: ACTOR },
      stdin: new TextEncoder().encode(JSON.stringify(wire(opts.input))),
      stdout: 'pipe',
      stderr: 'pipe',
    });
  };

  const bashCall = (root: string, command: string) => {
    return {
      hookEventName: 'PostToolUse',
      toolName: 'Bash',
      sessionId: 'abcdef12-3456-7890-abcd-ef1234567890',
      cwd: root,
      toolInput: { command },
    };
  };

  test('a git commit through the event script is a commit line; the command is nowhere in the log', () => {
    const root = project();

    flowLine({ root, at: Date.now() });

    const child = run({
      script: 'event.ts',
      root,
      input: bashCall(root, 'git commit -m "a secret message"'),
    });
    const last = EventStore.readAll({ root }).events.at(-1);

    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toBe('');
    expect([last?.type, last?.summary, last?.flowId]).toEqual(['commit', 'commit', FLOW]);
    expect(JSON.stringify(EventStore.readAll({ root }).events)).not.toContain('secret');
  });

  const git = (cwd: string, ...args: string[]): string => {
    return Bun.spawnSync({
      cmd: ['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
      cwd,
      stdout: 'pipe',
    })
      .stdout.toString()
      .trim();
  };

  test('a commit line carries the sha of HEAD as its ref, from a loose ref and from packed-refs', () => {
    const root = project();

    flowLine({ root, at: Date.now() });
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
    run({ script: 'event.ts', root, input: bashCall(root, 'git commit -m first') });
    git(root, 'pack-refs', '--all');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'second');
    git(root, 'pack-refs', '--all');
    run({ script: 'event.ts', root, input: bashCall(root, 'git commit -m second') });

    const lines = EventStore.readAll({ root }).events.filter((event) => {
      return event.type === 'commit';
    });

    expect(
      lines.map((entry) => {
        return entry.ref;
      }),
    ).toEqual([git(root, 'rev-parse', 'HEAD~1'), git(root, 'rev-parse', 'HEAD')]);
  });

  test('no ref when a later command moves HEAD or the commit left HEAD where it was; a cd after the commit does not skip it', () => {
    const root = project();

    flowLine({ root, at: Date.now() });
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first');

    for (const command of [
      'git commit -m first && git checkout -q -b other',
      'git commit -m first',
      'git commit -m first',
      'git commit -m first && cd ..',
    ]) {
      run({ script: 'event.ts', root, input: bashCall(root, command) });
    }

    expect(
      EventStore.readAll({ root })
        .events.filter((event) => {
          return event.type === 'commit';
        })
        .map((event) => {
          return event.ref;
        }),
    ).toEqual([undefined, git(root, 'rev-parse', 'HEAD'), undefined, undefined]);
  });

  test('a commit that runs in the project through -C or a cd is logged; GIT_DIR and an amend are not, and a message holding GIT_DIR= is', () => {
    const root = project();
    const sub = join(root, 'sub');

    mkdirSync(sub);
    flowLine({ root, at: Date.now() });
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first');

    const commits = () => {
      return EventStore.readAll({ root }).events.filter((e) => {
        return e.type === 'commit';
      });
    };

    const counts: number[] = [];

    for (const command of [
      `git -C ${root} commit -m x`,
      'git -C . commit -m x',
      'cd sub && git commit -m x',
      `GIT_DIR=${root}/.git git commit -m x`,
      `env GIT_DIR=${root}/.git git commit -m x`,
      'git commit --amend -m x',
      'git commit -m "GIT_DIR=x"',
    ]) {
      run({ script: 'event.ts', root, input: bashCall(root, command) });
      counts.push(commits().length);
    }

    expect(counts).toEqual([1, 2, 3, 3, 3, 3, 4]);
  });

  test('a detached HEAD records its sha', () => {
    const root = project();

    flowLine({ root, at: Date.now() });
    git(root, 'init', '-q');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'first');
    git(root, 'checkout', '-q', '--detach');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'second');
    run({ script: 'event.ts', root, input: bashCall(root, 'git commit -m second') });

    expect(
      EventStore.readAll({ root }).events.find((e) => {
        return e.type === 'commit';
      })?.ref,
    ).toBe(git(root, 'rev-parse', 'HEAD'));
  });

  test('a commit in another repository logs nothing here', () => {
    const root = project();
    const other = project();

    flowLine({ root, at: Date.now() });
    git(other, 'init', '-q');
    git(other, 'commit', '-q', '--allow-empty', '-m', 'x');

    for (const command of [
      `git -C ${other} commit -m x`,
      `cd ${other} && git commit -m x`,
      `git --git-dir=${other}/.git commit -m x`,
    ]) {
      run({ script: 'event.ts', root, input: bashCall(root, command) });
    }

    expect(
      EventStore.readAll({ root }).events.some((e) => {
        return e.type === 'commit';
      }),
    ).toBe(false);
  });

  test('a shell call that is not git writes nothing', () => {
    const root = project();

    flowLine({ root, at: Date.now() });
    run({ script: 'event.ts', root, input: bashCall(root, 'ls -la') });
    run({ script: 'event.ts', root, input: bashCall(root, 'git status') });
    expect(EventStore.readAll({ root }).events).toHaveLength(1);
  });

  const stopInput = (root: string) => {
    return {
      hookEventName: 'Stop',
      sessionId: SESSION,
      cwd: root,
    };
  };

  const editInput = (root: string) => {
    return {
      hookEventName: 'PostToolUse',
      toolName: 'Edit',
      sessionId: SESSION,
      cwd: root,
      toolInput: { filePath: join(root, 'a.txt') },
    };
  };

  test('the stop script prints the block, once, and prints nothing for a quiet turn or an active hook', () => {
    const root = project();

    flowLine({ root, at: Date.now() - 40 * MINUTE });

    const stopRun = (active: boolean) => {
      return run({
        script: 'board-stop.ts',
        root,
        input: { ...stopInput(root), stopHookActive: active },
      });
    };

    const quiet = stopRun(false);

    run({ script: 'event.ts', root, input: editInput(root) });

    const active = stopRun(true);
    const held = stopRun(false);
    const again = stopRun(false);
    const parsed = JSON.parse(held.stdout.toString());

    expect(quiet.stdout.toString()).toBe('');
    expect(active.stdout.toString()).toBe('');
    expect(held.exitCode).toBe(0);
    expect(parsed.decision).toBe('block');
    expect(parsed.reason).toContain(`flow set '${FLOW}'`);
    expect(again.stdout.toString()).toBe('');
    expect(run({ script: 'board-stop.ts', root, input: 'not an object' }).exitCode).toBe(0);
  });

  test('an edit through the event script holds the stop script; a changed file alone does not', () => {
    const root = project();

    flowLine({ root, at: Date.now() - 40 * MINUTE });
    writeFileSync(join(root, 'a.txt'), 'two\n');
    expect(run({ script: 'board-stop.ts', root, input: stopInput(root) }).stdout.toString()).toBe(
      '',
    );

    const edit = run({ script: 'event.ts', root, input: editInput(root) });
    const held = run({ script: 'board-stop.ts', root, input: stopInput(root) });

    expect(edit.exitCode).toBe(0);
    expect(edit.stdout.toString()).toBe('');
    expect(JSON.parse(held.stdout.toString()).decision).toBe('block');
  });
});
