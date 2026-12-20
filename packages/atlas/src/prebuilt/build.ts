import { AtlasConstants, AtlasGit } from '#src/common/constants';
import { MANIFEST_FILE, ProjectConfig } from '#src/common/project-config';
import { ReleaseCompute } from '#src/releases/compute';
import { GitRepository } from '#src/sources/git';
import { IndexBuild } from '#src/sources/index-build';
import { VulcanError } from '@venizia/vulcan-okf';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PairNames, PrebuiltConstants } from './constants.ts';
import { Envelope } from './envelope.ts';
import type { IIndexPayload } from './envelope.ts';

export interface IBuiltPair {
  sha: string;
  gz: string;
  envelope: string;
}

const REPOSITORY_NAME = /^[\w.-]+\/[\w.-]+$/;

const GITHUB_REMOTE = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/;

/** HEAD, or `commit` when one is named; a name that is not a commit of this repository is refused. */
const commitOf = (opts: { root: string; commit?: string }): string => {
  const named = opts.commit ?? 'HEAD';

  try {
    return GitRepository.run({
      cwd: opts.root,
      args: ['rev-parse', '--verify', `${named}^{commit}`],
    }).trim();
  } catch {
    throw VulcanError.of({
      message:
        opts.commit === undefined
          ? `atlas index: ${opts.root} has no commit to index`
          : `atlas index: ${opts.commit} is not a commit of ${opts.root}`,
    });
  }
};

/** `--repo`, else `GITHUB_REPOSITORY` (set in Actions), else the GitHub `origin`; always lowercase. */
const repositoryOf = (opts: { root: string; repo?: string }): string => {
  const origin = (): string | undefined => {
    const result = spawnSync('git', ['remote', 'get-url', 'origin'], {
      cwd: opts.root,
      encoding: 'utf8',
      env: AtlasGit.buildEnvironment(),
    });

    return result.status === 0 ? GITHUB_REMOTE.exec(result.stdout.trim())?.[1] : undefined;
  };

  const named = opts.repo ?? process.env.GITHUB_REPOSITORY ?? origin();

  if (named === undefined || !REPOSITORY_NAME.test(named)) {
    throw VulcanError.of({
      message: 'atlas index: cannot tell the repository - pass --repo <owner/name>',
    });
  }

  return named.toLowerCase();
};

/** The tags fingerprint a reader computes from `git ls-remote`, from this repository's own tags. */
const localTagsFingerprint = (opts: { root: string }): string => {
  const listed = GitRepository.run({
    cwd: opts.root,
    args: ['for-each-ref', 'refs/tags', '--format=%(refname)%09%(objectname)%09%(*objectname)'],
  });
  const refs = new Map<string, string>();

  const refLines = listed.split('\n').filter((entry) => {
    return entry.length > 0;
  });

  for (const line of refLines) {
    const [name, object, peeled] = line.split('\t');

    refs.set(name, object);

    if (peeled !== undefined && peeled.length > 0) {
      refs.set(`${name}^{}`, peeled);
    }
  }

  return GitRepository.tagsFingerprintOf({ refs });
};

const isInside = (opts: { path: string; directory: string }): boolean => {
  const from = relative(opts.directory, opts.path);

  return from !== '' && !from.startsWith('..') && !isAbsolute(from);
};

export class IndexPair {
  /**
   * The pair for HEAD: the index of the commit's tracked files, gzipped, and an envelope that signs it.
   * The index is built in a scratch worktree of the commit - never the working tree - so an untracked,
   * an ignored or an edited file cannot reach a published index, and the build is the one a pull makes.
   */
  static build(opts: {
    root: string;
    out: string;
    repo?: string;
    privateKey: string | undefined;
    atlasVersion: string;
    /** Publishing needs the whole history: a shallow checkout is refused instead of building a release table from part of it. */
    requireFullHistory?: boolean;
    /** The commit to index instead of HEAD (a full hash the caller resolved). */
    commit?: string;
  }): IBuiltPair {
    const root = resolve(opts.root);
    const out = resolve(root, opts.out);

    if (opts.privateKey === undefined || opts.privateKey.trim().length === 0) {
      throw VulcanError.of({
        message: `atlas index: no signing key - set ${PrebuiltConstants.KEY_ENV} to the private key \`atlas index keygen\` wrote`,
      });
    }

    if (!isInside({ path: out, directory: root })) {
      throw VulcanError.of({ message: 'atlas index: --out must be a folder inside the project' });
    }

    const sha = commitOf({ root, commit: opts.commit });
    const shallow =
      GitRepository.run({ cwd: root, args: ['rev-parse', '--is-shallow-repository'] }).trim() ===
      'true';

    if (shallow && opts.requireFullHistory === true) {
      throw VulcanError.of({
        message:
          'atlas index: the checkout is shallow, so its release table would come from part of the history - fetch it whole (actions/checkout: fetch-depth: 0)',
      });
    }

    const repo = repositoryOf({ root, repo: opts.repo });
    const scratch = join(
      root,
      PrebuiltConstants.SCRATCH_DIRECTORY,
      `atlas-index-${sha.slice(0, 8)}-${process.pid}`,
    );

    mkdirSync(join(root, PrebuiltConstants.SCRATCH_DIRECTORY), { recursive: true });
    GitRepository.run({ cwd: root, args: ['worktree', 'add', '--detach', scratch, sha] });

    try {
      const manifestFile = ProjectConfig.manifestFileOf({ dir: scratch });

      if (manifestFile === undefined) {
        throw VulcanError.of({
          message: `atlas index: ${sha.slice(0, 8)} has no ${MANIFEST_FILE} - run \`vulcan project sync\` and commit it`,
        });
      }

      const project = ProjectConfig.toAtlasProject({
        root: scratch,
        manifest: JSON.parse(readFileSync(manifestFile, 'utf8')),
        source: 'this repository',
      });
      const index = Buffer.from(IndexBuild.indexBytesOf({ project }));
      const gz = gzipSync(index, { level: 9 });
      const payload: IIndexPayload = {
        format: AtlasConstants.INDEX_FORMAT,
        sha,
        repo,
        atlas: opts.atlasVersion,
        builtAt: new Date().toISOString(),
        bytes: index.length,
        digest: createHash('sha256').update(gz).digest('hex'),
        tags: localTagsFingerprint({ root }),
        // A shallow checkout has part of the history: the release table below says so and a reader computes its own.
        history: !shallow,
        releases: ReleaseCompute.compute({ project }),
      };
      const names = PairNames.of({ sha });

      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, names.gz), gz);
      writeFileSync(
        join(out, names.envelope),
        Envelope.sign({ payload, privateKey: opts.privateKey }),
      );

      return { sha, gz: join(out, names.gz), envelope: join(out, names.envelope) };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
      spawnSync('git', ['worktree', 'prune'], { cwd: root, env: AtlasGit.buildEnvironment() });
    }
  }
}
