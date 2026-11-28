import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { GitAnswer } from '../../common/git-answer.ts';
import { initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

describe('GitAnswer.trimmed', () => {
  test('the trimmed output of git, and undefined when git fails', () => {
    const root = createProject({ files: { 'a.txt': 'a\n' } });
    const none = createProject({ files: {} });

    initRepo({ cwd: root });

    expect(GitAnswer.trimmed({ root, args: ['ls-files'] })).toBe('a.txt');
    expect(GitAnswer.trimmed({ root: none, args: ['rev-parse', '--git-dir'] })).toBeUndefined();
    expect(GitAnswer.trimmed({ root: join(none, 'gone'), args: ['status'] })).toBeUndefined();
  });
});
