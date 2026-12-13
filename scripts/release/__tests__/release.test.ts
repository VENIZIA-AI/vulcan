import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';

const SCRIPT = join(import.meta.dir, '..', 'release.ts');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const run = (opts: { cmd: string[]; cwd: string }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: opts.cmd,
    cwd: opts.cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'ci',
      GIT_AUTHOR_EMAIL: 'ci@example.dev',
      GIT_COMMITTER_NAME: 'ci',
      GIT_COMMITTER_EMAIL: 'ci@example.dev',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode ?? 1,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
};

const writeTrain = (opts: { root: string; version: string }): void => {
  for (const directory of ['okf', 'atlas', 'cli', 'board']) {
    const path = join(opts.root, 'packages', directory, 'package.json');

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `{ "name": "${directory}", "version": "${opts.version}" }\n`);
  }
};

describe('release.ts: the versions come from origin, not the checkout', () => {
  test('on another branch, with other versions and a dirty tree, it plans origin/develop and warns of nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'release-driver-'));
    const checkout = join(root, 'checkout');
    const git = (...args: string[]) => run({ cmd: ['git', ...args], cwd: checkout });

    roots.push(root);
    run({
      cmd: ['git', 'init', '--quiet', '--bare', '--initial-branch=develop', 'origin.git'],
      cwd: root,
    });
    run({ cmd: ['git', 'clone', '--quiet', 'origin.git', 'checkout'], cwd: root });
    writeTrain({ root: checkout, version: '0.2.0-1' });
    git('add', '.');
    git('commit', '--quiet', '-m', 'seed');
    git('push', '--quiet', 'origin', 'HEAD:develop');
    git('checkout', '--quiet', '-b', 'feature');
    writeTrain({ root: checkout, version: '0.1.0' });
    git('commit', '--quiet', '-am', 'other work');
    writeFileSync(join(checkout, 'dirty.txt'), 'not committed\n');

    const result = run({ cmd: [process.execPath, SCRIPT, '--dry-run'], cwd: checkout });

    expect(result.output).toContain(
      "release: the train is at 0.2.0-1 on origin/develop; bump 'prerelease'",
    );
    expect(result.output).toContain('--ref develop');
    expect(result.output).not.toContain('release: !');
    expect(result.code).toBe(0);
  });
});
