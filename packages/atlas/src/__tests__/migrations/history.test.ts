import { ProjectConfig } from '#src/common/project-config';
import { ChangelogHistory } from '#src/migrations/index';
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const RELEASED =
  "---\nversion: 0.4.1\npackages: ['@a/kernel']\nreleased: 2026-11-01\n---\n\n## Added\n- **A** `a-item`: a.\n";

/** The history problems of a released folder committed as `before` and now reading `after`. */
const problemsOf = (opts: { before: string; after: string }): string[] => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-history-frontmatter-'));
  const log = join(root, 'changes', '0.4.1', 'log.md');

  roots.push(root);
  mkdirSync(join(root, 'changes', '0.4.1'), { recursive: true });
  writeFileSync(log, opts.before);

  for (const args of [
    ['init', '-q', '-b', 'main'],
    ['config', 'user.email', 't@t.t'],
    ['config', 'user.name', 't'],
    ['add', '-A'],
    ['commit', '-q', '-m', 'base'],
  ]) {
    const done = spawnSync('git', args, { cwd: root, timeout: 30_000, killSignal: 'SIGKILL' });

    expect(done.status).toBe(0);
  }

  writeFileSync(log, opts.after);

  return ChangelogHistory.scan({
    project: ProjectConfig.toAtlasProject({
      root,
      manifest: {
        schemaVersion: 1,
        packages: [{ name: '@a/kernel', dir: 'kernel', aliases: [], retired: false }],
        knowledge: { changelogs: 'changes', migrationFrom: '0.4.1' },
        release: { tagPattern: '<dir>-v<version>', ignoreTags: [] },
      },
    }),
    base: 'HEAD',
  }).map((problem) => {
    return problem.message;
  });
};

describe.each([
  [
    'a CRLF file',
    (text: string) => {
      return text.replace(/\n/g, '\r\n');
    },
  ],
  [
    'fence lines ending in spaces',
    (text: string) => {
      return text.replace(/^---$/gm, '--- ');
    },
  ],
])('ChangelogHistory.scan: %s', (_name, written) => {
  const withHighlights = RELEASED.replace(
    'released: 2026-11-01',
    'released: 2026-11-01\nhighlights:\n  - One',
  );

  // Both answers together: a folder the reader does not see as released reports no change at all.
  test('highlights as the last key are not a change of the release, a body edit beside them is', () => {
    const before = written(RELEASED);
    const edited = written(withHighlights.replace('a.\n', 'changed.\n'));

    expect(problemsOf({ before, after: written(withHighlights) })).toEqual([]);
    expect(problemsOf({ before, after: edited }).join()).toContain('is frozen');
  });
});
