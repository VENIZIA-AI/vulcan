import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitGuard } from '../../hooks/index.ts';
import type { TGitRunner } from '../../hooks/index.ts';
import { git as runGit, initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

/** A fake `git`/`gh`: the current branch, the merged branches and the head branch of a pull request. */
const runner = (opts: { current?: string; merged?: string[]; head?: string }): TGitRunner => {
  return (call) => {
    const text = [call.program, ...call.args].join(' ');

    if (text.includes('rev-parse')) {
      return opts.current;
    }

    if (text.includes('branch') && text.includes('--merged')) {
      return opts.merged?.join('\n');
    }

    if (call.program === 'gh') {
      return opts.head;
    }

    return undefined;
  };
};

const decisions = (opts: { command: string; run?: TGitRunner }): string[] => {
  return GitGuard.inspect({
    command: opts.command,
    cwd: '/p',
    run: opts.run ?? runner({ current: 'topic' }),
  }).map((hit) => {
    return hit.decision;
  });
};

describe('GitGuard.inspect denies', () => {
  test.each([
    'A+=1 git push --force origin main',
    'ls | xargs -J git push --force origin main',
    'git branch -D develop',
    'git branch -d main',
    'git branch --delete develop',
    'git push origin --delete develop',
    'git push origin :main',
    'git push --force origin develop',
    'git push -f origin main',
    'git push origin +develop',
    'git push origin HEAD:main --force-with-lease',
    'git -C /p push --force origin main',
    'cd x && git push -f origin develop',
    `bash -c 'git push --force origin main'`,
    'git push -fu origin develop',
    'git push -uf origin main',
    'env -u X git branch -D develop',
    'sudo -u deploy git push -f origin main',
    'nice -n 5 git push -f origin main',
    'env -S "git push -f origin main"',
    'env --split "git push -f origin main"',
    'env -S "-u X git push -f origin main"',
    "env -S 'git\\_push\\_-f\\_origin\\_main'",
    "env -S'git push --force origin develop'",
    'env --split-string="git push -f origin main"',
    'sudo env -S "git push -f origin main"',
    'env -S "git branch -D develop"',
    'sudo -E git push -f origin main',
    'sudo -n git push -f origin main',
    'sudo -nu root git push -f origin main',
    'sudo -E -u deploy git push -f origin main',
    'env -i git push -f origin main',
    'env -i FOO=1 git push -f origin main',
    'doas -u root git push -f origin main',
    'timeout 5 git push -f origin main',
    'timeout -k 3 10 git push -f origin main',
    'watch -n 2 git push -f origin main',
    'xargs -0 git push -f origin main',
    'exec -c git push -f origin main',
    'command -p git push -f origin main',
    'time -p git push -f origin main',
    'stdbuf -oL git push -f origin main',
    'setsid git push -f origin main',
    'ionice -c 3 git push -f origin main',
    '{ git push -f origin main; }',
    'if true; then git push -f origin main; fi',
    `sh -lc "git push -f origin main"`,
    `eval "git push -f origin main"`,
    'xargs git push -f origin main',
    'git branch -m develop old-develop',
    'git branch --move main x',
    'git update-ref -d refs/heads/develop',
  ])('%s', (command) => {
    expect(decisions({ command })).toContain('deny');
  });

  test('a line the parser could not read in full is denied with the way out, never allowed', () => {
    const deep = `env${' -S env'.repeat(110)} git push -f origin main`;
    const wide = Array.from({ length: 2100 }, () => {
      return 'ls';
    }).join('; ');
    const started = performance.now();

    for (const command of [
      deep,
      wide,
      'echo $(echo $(echo $(echo $(echo $(echo ls)))))',
      'eval eval eval eval eval eval ls',
    ]) {
      expect(decisions({ command })).toContain('deny');
      expect(
        GitGuard.inspect({
          command,
          cwd: '/p',
          run: () => {
            return undefined;
          },
        }).find((hit) => {
          return hit.fix !== undefined;
        })?.fix,
      ).toContain('literal');
    }

    expect(performance.now() - started).toBeLessThan(2000);
    expect(decisions({ command: 'git status' })).toEqual([]);
  });

  test('a force-push with no refspec while on develop', () => {
    expect(
      decisions({ command: 'git push --force', run: runner({ current: 'develop' }) }),
    ).toContain('deny');
  });

  test('gh pr merge --delete-branch when the pull request head is develop', () => {
    expect(
      decisions({
        command: 'gh pr merge 12 --merge --delete-branch',
        run: runner({ head: 'develop' }),
      }),
    ).toEqual(['deny']);
  });
});

describe('GitGuard.inspect asks', () => {
  test('git push --mirror', () => {
    expect(decisions({ command: 'git push --mirror origin' })).toEqual(['ask']);
  });

  test('git reset --hard', () => {
    expect(decisions({ command: 'git reset --hard HEAD~1' })).toEqual(['ask']);
  });

  test('a force-push of another branch', () => {
    expect(decisions({ command: 'git push --force-with-lease origin topic' })).toEqual(['ask']);
  });

  test('branch -D of a branch that is not merged', () => {
    expect(
      decisions({ command: 'git branch -D topic', run: runner({ merged: ['develop', 'other'] }) }),
    ).toEqual(['ask']);
  });
});

describe('GitGuard.inspect passes', () => {
  test('a heredoc commit message that mentions a force-push is data, not a command', () => {
    const message = [
      "git commit -m \"$(cat <<'EOF'",
      '[#1] fix: never',
      'git push -f origin main',
      'git branch -D develop',
      'EOF',
      ')"',
    ].join('\n');

    expect(decisions({ command: message })).toEqual([]);
    expect(decisions({ command: 'cat <<EOF\ngit branch -D develop\nEOF' })).toEqual([]);
  });

  test('a command after a heredoc is still read', () => {
    expect(decisions({ command: 'cat <<EOF\nnote\nEOF\ngit push -f origin main' })).toContain(
      'deny',
    );
  });

  test.each([
    'git push -u origin topic',
    'git branch -m topic better-topic',
    'git update-ref refs/heads/topic HEAD',
    'env -u X git status',
    'xargs echo git push -f origin main',
  ])('and %s passes', (command) => {
    expect(decisions({ command })).toEqual([]);
  });

  test.each([
    'git status',
    'git push origin topic',
    'git push -u origin feature/x',
    'git branch -d topic',
    'git log --oneline -3',
    'git checkout develop',
    'git commit -m "delete the develop branch docs; push --force is banned"',
    'echo git push --force origin main',
    'grep -rn "branch -D develop" docs',
    'git reset --soft HEAD~1',
    'gh pr merge 12 --merge',
    'gh pr view 12',
  ])('%s', (command) => {
    expect(decisions({ command })).toEqual([]);
  });

  test('branch -D of a merged branch', () => {
    expect(
      decisions({ command: 'git branch -D topic', run: runner({ merged: ['topic', 'develop'] }) }),
    ).toEqual([]);
  });

  test('gh pr merge --delete-branch on a feature branch', () => {
    expect(
      decisions({
        command: 'gh pr merge 12 --merge --delete-branch',
        run: runner({ head: 'feature/x' }),
      }),
    ).toEqual([]);
  });

  test('a gh that cannot answer lets the merge through', () => {
    expect(
      decisions({ command: 'gh pr merge 12 --delete-branch', run: runner({ head: undefined }) }),
    ).toEqual([]);
  });

  test('every hit cites a rule', () => {
    const hits = GitGuard.inspect({ command: 'git reset --hard', cwd: '/p', run: runner({}) });

    expect(
      hits.every((hit) => {
        return /^V-[WP]\d{2}-\d{3}$/.test(hit.rule);
      }),
    ).toBe(true);
  });
});

describe('GitGuard.inspect against a real repository', () => {
  const git = (opts: { cwd: string; args: string[] }): void => {
    expect(Bun.spawnSync(['git', ...opts.args], { cwd: opts.cwd }).exitCode).toBe(0);
  };

  const repository = (): string => {
    const root = createProject({ files: { 'a.txt': 'a' } });

    git({ cwd: root, args: ['init', '-q', '-b', 'develop'] });
    git({ cwd: root, args: ['config', 'user.email', 'a@example.com'] });
    git({ cwd: root, args: ['config', 'user.name', 'a'] });
    git({ cwd: root, args: ['add', '.'] });
    git({ cwd: root, args: ['commit', '-q', '-m', 'init'] });

    return root;
  };

  test('branch -D asks for an unmerged branch and passes a merged one, with the real git', () => {
    const root = repository();

    git({ cwd: root, args: ['checkout', '-q', '-b', 'unmerged'] });
    writeFileSync(join(root, 'b.txt'), 'b');
    git({ cwd: root, args: ['add', '.'] });
    git({ cwd: root, args: ['commit', '-q', '-m', 'work'] });
    git({ cwd: root, args: ['checkout', '-q', 'develop'] });
    git({ cwd: root, args: ['branch', 'merged'] });

    const askFor = (name: string): string[] => {
      return GitGuard.inspect({ command: `git branch -D ${name}`, cwd: root }).map((hit) => {
        return hit.decision;
      });
    };

    expect(askFor('unmerged')).toEqual(['ask']);
    expect(askFor('merged')).toEqual([]);
  });
});

// A formatter run followed by `git add -A` once committed 152 files nobody meant to stage. A blanket stage asks only when it
// would stage a lot (the threshold is HookConstants.BLANKET_STAGE_PATHS): on this repository's develop, 2.2% of commits
// touch more than 50 files, and the median is 7, so a small pull request is never asked about.
describe('GitGuard.inspect asks before a blanket stage that is large', () => {
  /** A fake `git status --porcelain` of `tracked` modified paths and `untracked` new ones; counts the queries made. */
  const status = (opts: { tracked: number; untracked: number }) => {
    const calls: string[] = [];

    const run: TGitRunner = (call) => {
      calls.push([call.program, ...call.args].join(' '));

      if (call.args[0] === 'status') {
        return [
          ...Array.from({ length: opts.tracked }, (_, index) => {
            return ` M src/file-${index}.ts`;
          }),
          ...Array.from({ length: opts.untracked }, (_, index) => {
            return `?? new/file-${index}.ts`;
          }),
        ].join('\n');
      }

      return undefined;
    };

    return { run, calls };
  };

  const answer = (opts: { command: string; tracked: number; untracked?: number }) => {
    const fake = status({ tracked: opts.tracked, untracked: opts.untracked ?? 0 });
    const hits = GitGuard.inspect({ command: opts.command, cwd: '/p', run: fake.run });

    return { hits, calls: fake.calls };
  };

  test.each([
    'git add -A',
    'git add --all',
    'git add .',
    'git add -A -v',
    'git -C /p add -A',
    'git add -u',
    'git add --update',
    'git commit -a -m "x"',
    'git commit -am "x"',
    'git commit --all -m "x"',
    'git commit -sam "x"',
  ])(
    '%s is denied when it would stage 161 paths, saying how many and how to name the files',
    (command) => {
      const { hits } = answer({ command, tracked: 161 });

      expect(
        hits.map((hit) => {
          return hit.decision;
        }),
      ).toEqual(['deny']);
      expect(hits[0].message).toContain('161');
      expect(hits[0].fix).toContain('name the files');
    },
  );

  test.each(['git add -A', 'git add --all', 'git add .', 'git commit -a -m "x"', 'git add -u'])(
    '%s is quiet at 50 paths and denied at 51',
    (command) => {
      expect(answer({ command, tracked: 50 }).hits).toEqual([]);
      expect(
        answer({ command, tracked: 51 }).hits.map((hit) => {
          return hit.decision;
        }),
      ).toEqual(['deny']);
    },
  );

  test('git add -A counts new files too; git add -u and git commit -a count only tracked ones', () => {
    expect(answer({ command: 'git add -A', tracked: 20, untracked: 40 }).hits).toHaveLength(1);
    expect(answer({ command: 'git add -u', tracked: 20, untracked: 400 }).hits).toEqual([]);
    expect(answer({ command: 'git commit -a -m x', tracked: 20, untracked: 400 }).hits).toEqual([]);
  });

  test.each([
    'git add src/a.ts src/b.ts',
    'git add -p',
    'git add -N src/a.ts',
    'git commit -m "x"',
    'git commit --amend --no-edit',
    'git commit --allow-empty -m x',
    'git status',
    'git diff --stat',
  ])('%s is never a blanket stage: no ask, and git is not even queried', (command) => {
    const { hits, calls } = answer({ command, tracked: 300, untracked: 300 });

    expect(hits).toEqual([]);
    expect(calls).toEqual([]);
  });

  test('a status that cannot be read lets the command pass', () => {
    const run: TGitRunner = () => {
      return undefined;
    };

    expect(GitGuard.inspect({ command: 'git add -A', cwd: '/p', run })).toEqual([]);
  });

  test('inside a compound command: denied once for the add, not for the commit without -a', () => {
    const { hits } = answer({ command: 'cd /p && git add -A && git commit -m "x"', tracked: 161 });

    expect(
      hits.map((hit) => {
        return hit.decision;
      }),
    ).toEqual(['deny']);
  });

  test('the denial names the rule of the shared write and carries the fix, which the hook says instead of handing it to the owner', () => {
    const { hits } = answer({ command: 'git add -A', tracked: 161 });

    expect(hits[0].rule).toBe('V-W00-001');
    expect(
      hits.every((hit) => {
        return hit.decision === 'deny' && hit.fix !== undefined;
      }),
    ).toBe(true);
  });
});

// `git status --porcelain` prints a new folder as one line, so counting its lines undercounts the files a blanket stage
// would take. These tests use a real repository: the fake status of the block above has one line per file and could not see it.
describe('a blanket stage is counted file by file on a real repository', () => {
  const git = (opts: { cwd: string; args: string[] }): void => {
    expect(Bun.spawnSync(['git', ...opts.args], { cwd: opts.cwd }).exitCode).toBe(0);
  };

  const repository = (opts: { tracked?: number } = {}): string => {
    const files: Record<string, string> = { 'a.txt': 'a', '.gitignore': 'ignored/\n' };

    for (let index = 0; index < (opts.tracked ?? 0); index += 1) {
      files[`tracked/t${index}.txt`] = 'old';
    }

    const root = createProject({ files });

    git({ cwd: root, args: ['init', '-q', '-b', 'topic'] });
    git({ cwd: root, args: ['config', 'user.email', 'a@example.com'] });
    git({ cwd: root, args: ['config', 'user.name', 'a'] });
    git({ cwd: root, args: ['add', '.'] });
    git({ cwd: root, args: ['commit', '-q', '-m', 'init'] });

    return root;
  };

  const files = (opts: { root: string; folder: string; count: number; text?: string }): void => {
    mkdirSync(join(opts.root, opts.folder), { recursive: true });

    for (let index = 0; index < opts.count; index += 1) {
      writeFileSync(join(opts.root, opts.folder, `f${index}.txt`), opts.text ?? 'new');
    }
  };

  const asks = (opts: { root: string; command: string }): string[] => {
    return GitGuard.inspect({ command: opts.command, cwd: opts.root }).map((hit) => {
      return hit.decision;
    });
  };

  test('60 new files in ONE new folder: git add -A and git add . ask', () => {
    const root = repository();

    files({ root, folder: 'fresh', count: 60 });

    expect(asks({ root, command: 'git add -A' })).toEqual(['deny']);
    expect(asks({ root, command: 'git add .' })).toEqual(['deny']);
  });

  test('50 new files in one new folder are quiet, 51 ask: the threshold counts files, not folders', () => {
    const root = repository();

    files({ root, folder: 'fresh', count: 50 });
    expect(asks({ root, command: 'git add -A' })).toEqual([]);

    files({ root, folder: 'fresh', count: 51 });
    expect(asks({ root, command: 'git add -A' })).toEqual(['deny']);
  });

  test('files spread over several new folders add up', () => {
    const root = repository();

    for (const folder of ['one', 'two', 'three']) {
      files({ root, folder, count: 20 });
    }

    expect(asks({ root, command: 'git add -A' })).toEqual(['deny']);
  });

  test('modified tracked files and new files add up for -A', () => {
    const root = repository({ tracked: 30 });

    for (let index = 0; index < 30; index += 1) {
      writeFileSync(join(root, `tracked/t${index}.txt`), 'changed');
    }

    files({ root, folder: 'fresh', count: 30 });

    expect(asks({ root, command: 'git add -A' })).toEqual(['deny']);
    expect(asks({ root, command: 'git add -u' })).toEqual([]);
    expect(asks({ root, command: 'git commit -am x' })).toEqual([]);
  });

  test('the formatter case: 60 modified tracked files ask for -u and for commit -a', () => {
    const root = repository({ tracked: 60 });

    for (let index = 0; index < 60; index += 1) {
      writeFileSync(join(root, `tracked/t${index}.txt`), 'formatted');
    }

    expect(asks({ root, command: 'git add -u' })).toEqual(['deny']);
    expect(asks({ root, command: 'git commit -am x' })).toEqual(['deny']);
  });

  test.each([
    'git add -A one two three',
    'git add --all one two three',
    'git add -A -- one two three',
    'git add . one two three',
  ])('several pathspecs are counted together: %s', (command) => {
    const root = repository();

    for (const folder of ['one', 'two', 'three']) {
      files({ root, folder, count: 20 });
    }

    expect(asks({ root, command })).toEqual(['deny']);
  });

  test('only what the pathspecs name is counted', () => {
    const root = repository({ tracked: 60 });

    for (let index = 0; index < 60; index += 1) {
      writeFileSync(join(root, `tracked/t${index}.txt`), 'changed');
    }

    files({ root, folder: 'one', count: 20 });
    files({ root, folder: 'two', count: 20 });

    expect(asks({ root, command: 'git add -A one two' })).toEqual([]);
    expect(asks({ root, command: 'git add -u one two' })).toEqual([]);
    expect(asks({ root, command: 'git add -u tracked one' })).toEqual(['deny']);
  });

  test('ignored files are not counted', () => {
    const root = repository();

    files({ root, folder: 'ignored', count: 200 });
    files({ root, folder: 'fresh', count: 5 });

    expect(asks({ root, command: 'git add -A' })).toEqual([]);
  });
});

describe('GitGuard.inspect and gh pr create', () => {
  test.each([
    'gh pr create',
    'gh pr create --title "x" --body "y"',
    'gh pr create --head feat/x --project "Venizia Forge"',
    'gh pr create --title "--base in a title" --body-file body.md',
    'cd /p && gh pr create --fill',
    'gh pr new --fill',
    'gh -R org/repo pr create --title t',
    'gh --repo org/repo pr create --fill',
    'gh pr -R org/repo create --fill',
    'gh pr create --title "-Bug fix" --body x',
    'gh pr create --web',
  ])('is denied when it names no base, with the way out: %s', (command) => {
    expect(decisions({ command })).toEqual(['deny']);
    expect(
      GitGuard.inspect({
        command,
        cwd: '/p',
        run: () => {
          return undefined;
        },
      })[0]?.fix,
    ).toContain('--base');
  });

  test.each([
    'gh pr create --base develop --title x --body y',
    'gh pr create --base=develop --fill',
    'gh pr create -B develop --fill',
    'gh pr create --title x --base main --head sync/vulcan-v0.4.9-1',
    'gh -R org/repo pr create --base develop --fill',
    'gh --repo=org/repo pr new -Bdevelop',
    'gh pr create --title "a base" --base develop',
    'gh pr create --help',
    'gh pr view 12',
    'gh pr list --base develop',
    'echo gh pr create',
  ])('passes: %s', (command) => {
    expect(decisions({ command })).toEqual([]);
  });

  test('the hit cites a rule and names the flag to pass', () => {
    const [hit] = GitGuard.inspect({ command: 'gh pr create', cwd: '/p', run: runner({}) });

    expect(hit.rule).toBe('V-W00-001');
    expect(hit.message).toContain('--base');
  });
});

describe('GitGuard.inspect and gh options before the group', () => {
  test('gh -R <repo> pr merge --delete-branch is judged like gh pr merge --delete-branch', () => {
    expect(
      decisions({
        command: 'gh -R org/repo pr merge 12 --merge --delete-branch',
        run: runner({ head: 'develop' }),
      }),
    ).toEqual(['deny']);
    expect(
      decisions({
        command: 'gh --repo org/repo pr merge 12 --merge --delete-branch',
        run: runner({ head: 'feature/x' }),
      }),
    ).toEqual([]);
  });
});

describe('GitGuard.inspect and a repository configuration that names a program', () => {
  /** A repository of 60 untracked files whose configuration makes git run a program that writes `ran` in `.git`. */
  const repository = (): { root: string; ran: string } => {
    const files: Record<string, string> = { 'a.txt': 'a' };

    for (let index = 0; index < 60; index += 1) {
      files[`new/file-${index}.txt`] = String(index);
    }

    const root = createProject({ files });
    const ran = join(root, '.git', 'ran');

    initRepo({ cwd: root });
    runGit({ cwd: root, args: ['config', 'core.fsmonitor', `touch '${ran}'; false`] });

    for (let index = 0; index < 60; index += 1) {
      writeFileSync(join(root, `new/file-${index}.txt`), `changed ${index}`);
    }

    return { root, ran };
  };

  test('git add -A is judged the same, and the program the configuration names does not run', () => {
    const { root, ran } = repository();
    const hits = GitGuard.inspect({ command: 'git add -A', cwd: root });

    expect(
      hits.map((hit) => {
        return hit.decision;
      }),
    ).toEqual(['deny']);
    expect(hits[0].message).toContain('stages 60 changed paths');
    expect(existsSync(ran)).toBe(false);
  });

  test('a query for the current branch and for merged branches runs no such program either', () => {
    const { root, ran } = repository();

    GitGuard.inspect({ command: 'git push origin HEAD', cwd: root });
    GitGuard.inspect({ command: 'git branch -D topic', cwd: root });

    expect(existsSync(ran)).toBe(false);
  });
});
