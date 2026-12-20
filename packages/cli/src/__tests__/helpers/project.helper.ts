import { RepoTmp } from '@venizia/dev-configs/testing';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** The repository's test folder, from this file: a run from any folder, with no preload, keeps out of the system temp. */
const TEST_TMP = RepoTmp.apply({ root: RepoTmp.findRoot({ start: import.meta.dir }) });

const createdRoots: string[] = [];

/** A throwaway project directory holding exactly `files` (path to content). */
export const createProject = (opts: { files: Record<string, string> }): string => {
  const root = mkdtempSync(join(TEST_TMP, 'vulcan-project-'));

  createdRoots.push(root);

  const fileEntries = Object.entries(opts.files);

  for (const [path, content] of fileEntries) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  return root;
};

/**
 * A registry-shaped tarball of a folder: unlike a `file:` folder dependency, which bun installs as
 * symlinks, it unpacks into real files, the way a published package does.
 */
export const packFolder = (opts: { folder: string }): string => {
  const destination = createProject({ files: {} });
  const result = Bun.spawnSync(['bun', 'pm', 'pack', '--destination', destination, '--quiet'], {
    cwd: opts.folder,
  });

  if (result.exitCode !== 0) {
    throw new Error(`bun pm pack failed in ${opts.folder}: ${result.stderr.toString()}`);
  }

  const [tarball] = readdirSync(destination).filter((name) => {
    return name.endsWith('.tgz');
  });

  return join(destination, tarball);
};

/**
 * Removes every project made so far, all at once: a file whose cli runs each make a private HOME and PATH leaves over a
 * hundred folders, and one by one they outlast a hook's five seconds on a slow CI disk.
 */
export const removeProjects = async (): Promise<void> => {
  await Promise.all(
    createdRoots.splice(0).map((root) => {
      return rm(root, { recursive: true, force: true });
    }),
  );
};
