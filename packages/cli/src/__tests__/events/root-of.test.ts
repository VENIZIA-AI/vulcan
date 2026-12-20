import { afterAll, describe, expect, test } from 'bun:test';
import { realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { EventSettings } from '../../events/index.ts';
import { GUARD_MANIFEST_FILE } from '../helpers/guard-manifest.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const project = (files: Record<string, string> = {}): string => {
  return realpathSync(createProject({ files: { [GUARD_MANIFEST_FILE]: '{}', ...files } }));
};

describe('EventSettings.rootOf', () => {
  test('a cwd in a subfolder of the project is the project', () => {
    const root = project({ 'apps/x/a.ts': '' });

    expect(EventSettings.rootOf({ cwd: join(root, 'apps', 'x') })).toBe(root);
  });

  test('a repository inside the project is a project of its own', () => {
    const root = project({ 'child/.git/HEAD': '' });

    expect(EventSettings.rootOf({ cwd: join(root, 'child') })).toBe(join(root, 'child'));
  });

  test('a cwd that no longer exists is the nearest folder above it that holds a marker', () => {
    const root = project();

    expect(EventSettings.rootOf({ cwd: join(root, 'gone', 'deeper') })).toBe(root);
  });

  test('a cwd with .. is the root of the folder it names', () => {
    const root = project({ 'apps/x/a.ts': '', 'other/.git/HEAD': '' });

    expect(EventSettings.rootOf({ cwd: join(root, 'apps', 'x', '..', '..', 'other') })).toBe(
      join(root, 'other'),
    );
  });

  test('a link into another repository is that repository', () => {
    const outer = project({ 'vendor/.keep': '' });
    const inner = project({ 'pkg/.git/HEAD': '', 'pkg/src/a.ts': '' });

    symlinkSync(join(inner, 'pkg'), join(outer, 'vendor', 'b'));

    expect(EventSettings.rootOf({ cwd: join(outer, 'vendor', 'b', 'src') })).toBe(
      join(inner, 'pkg'),
    );
  });

  test('a worktree or a clone under .agents/local is the outer project, not a repository of its own', () => {
    const root = project({
      '.agents/local/worktrees/feat/.git': 'gitdir: /x',
      '.agents/local/worktrees/feat/src/a.ts': '',
      '.agents/local/clones/dep/.git/HEAD': '',
    });

    expect(EventSettings.rootOf({ cwd: join(root, '.agents/local/worktrees/feat/src') })).toBe(
      root,
    );
    expect(EventSettings.rootOf({ cwd: join(root, '.agents/local/clones/dep') })).toBe(root);
  });

  test('a repository elsewhere keeps the rule: a .git is a project', () => {
    const root = project({ 'tools/dep/.git/HEAD': '' });

    expect(EventSettings.rootOf({ cwd: join(root, 'tools', 'dep') })).toBe(
      join(root, 'tools', 'dep'),
    );
  });
});
