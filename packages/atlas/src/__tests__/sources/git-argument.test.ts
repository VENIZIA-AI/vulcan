import { describe, expect, test, afterEach, beforeEach } from 'bun:test';
import { GitArgument } from '#src/common/git-argument';
import { ProjectConfig } from '#src/common/project-config';
import { GitRepository } from '#src/sources/git';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('GitArgument.isOptionLike', () => {
  test('a value that starts with a dash, after any space, is read by git as an option', () => {
    for (const value of ['-x', '--version', '  --version', '-']) {
      expect(GitArgument.isOptionLike({ value }), value).toBe(true);
    }

    for (const value of [
      'owner/repo',
      'https://example.com/a.git',
      '/srv/git/a.git',
      'a-b',
      'develop',
    ]) {
      expect(GitArgument.isOptionLike({ value }), value).toBe(false);
    }
  });
});

describe('a repository that git would read as an option', () => {
  test('git is not asked: the remote is unreachable, and a clone is refused', () => {
    expect(GitRepository.lsRemote({ url: '--version', ref: 'develop' })).toEqual({
      reachable: false,
    });
    expect(
      GitRepository.lsRemote({ url: 'https://example.invalid/a.git', ref: '--version' }),
    ).toEqual({
      reachable: false,
    });
    expect(() => {
      return GitRepository.updateClone({ url: '--version', gitDir: '.agents/tmp/none' });
    }).toThrow("the repository must not start with '-'");

    stderr.claim({
      parts: [
        '[GitRepository.lsRemote] the remote could not be asked',
        "the repository must not start with '-'",
      ],
    });
    stderr.claim({
      parts: [
        '[GitRepository.lsRemote] the remote could not be asked',
        "the ref must not start with '-'",
      ],
    });
  });
});

describe('sources of the manifest', () => {
  test('a source whose repo or ref starts with a dash is left out, the others stay', () => {
    const project = ProjectConfig.toAtlasProject({
      root: '.',
      manifest: {
        schemaVersion: 1,
        sources: [
          { name: 'good', repo: 'acme/good', ref: 'develop' },
          { name: 'bad-repo', repo: '--version', ref: 'develop' },
          { name: 'bad-ref', repo: 'acme/other', ref: '-x' },
          { name: '--only', repo: 'acme/flag', ref: 'develop' },
          { name: 'bad name', repo: 'acme/space', ref: 'develop' },
        ],
      },
    });

    expect(
      project.sources.map((source) => {
        return source.name;
      }),
    ).toEqual(['good']);
  });
});

describe('GitArgument.isSourceName', () => {
  test('a source name is a plain name that no program reads as a flag', () => {
    for (const value of ['ignis', 'ignis-2.core_x', 'a1']) {
      expect(GitArgument.isSourceName({ value }), value).toBe(true);
    }

    for (const value of ['--only', '-x', '.hidden', 'a b', '', 'a/b', 'a\nb']) {
      expect(GitArgument.isSourceName({ value }), value).toBe(false);
    }
  });
});
