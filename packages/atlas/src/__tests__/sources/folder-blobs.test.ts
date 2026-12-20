import { GitLocal } from '#src/common/git-local';
import { ProjectConfig } from '#src/common/project-config';
import { MigrateApply, MigratePlan } from '#src/migrations/index';
import { FolderHistory, ReleaseCompute, ReleaseStore } from '#src/releases/index';
import { FolderBlobs } from '#src/sources/folder-blobs';
import { GitRepository } from '#src/sources/git';
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CapturedStderr } from '../helpers/stderr.helper.ts';
import {
  commitAll,
  git,
  makeTempDirectory,
  TEMP_DIRECTORIES,
  writeSourceFile,
} from './source-repo.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterAll(() => {
  for (const directory of TEMP_DIRECTORIES) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const block = (n: number): string => {
  return `  symbols: [Thing.make]\n  upgrade: { before: "Thing.make()", after: "Up${n}()" }\n  downgrade: { steps: ["Down${n}"] }\n`;
};

const log = (ids: string[]): string => {
  return `---\ntitle: 0.4.5\nversion: 0.4.5\npackages: ['@x/kernel']\n---\n\n## Breaking\n${ids
    .map((id) => {
      return `- **${id}** \`${id}\`: text.\n`;
    })
    .join('')}`;
};

const MANIFEST = `${JSON.stringify({
  schemaVersion: 1,
  name: 'src',
  packages: [
    { name: '@x/kernel', dir: 'kernel', path: 'packages/kernel', aliases: [], retired: false },
  ],
  knowledge: { changelogs: 'changes' },
  release: { tagPattern: '<dir>-v<version>', ignoreTags: [] },
})}\n`;

/** A source whose line 0.4.5 changes at each prerelease tag, served as a git remote that allows partial clones and fetching a blob by id. */
const remote = () => {
  const bare = join(makeTempDirectory({ prefix: 'atlas-blobs-bare-' }), 'source.git');
  const work = makeTempDirectory({ prefix: 'atlas-blobs-work-' });

  git({ cwd: work, args: ['init', '-q', '-b', 'develop'] });
  git({ cwd: work, args: ['init', '-q', '--bare', '-b', 'develop', bare] });
  git({ cwd: bare, args: ['config', 'uploadpack.allowFilter', 'true'] });
  git({ cwd: bare, args: ['config', 'uploadpack.allowAnySHA1InWant', 'true'] });
  writeSourceFile({ work, path: '.agents/vulcan.manifest.json', text: MANIFEST });
  commitAll({ work, message: 'chore: manifest' });

  const state = (opts: { tag: string; ids: string[]; blocks: Record<string, number> }): void => {
    writeSourceFile({ work, path: 'changes/0.4.5/log.md', text: log(opts.ids) });
    writeSourceFile({
      work,
      path: 'changes/0.4.5/migration.yaml',
      text: opts.ids
        .map((id) => {
          return `${id}:\n${block(opts.blocks[id])}`;
        })
        .join(''),
    });
    commitAll({ work, message: opts.tag });
    git({ cwd: work, args: ['tag', '-a', opts.tag, '-m', opts.tag] });
  };

  state({ tag: 'kernel-v0.4.5-14', ids: ['aa'], blocks: { aa: 1 } });
  state({ tag: 'kernel-v0.4.5-15', ids: ['aa', 'bb'], blocks: { aa: 1, bb: 2 } });
  state({ tag: 'kernel-v0.4.5-16', ids: ['aa', 'bb'], blocks: { aa: 1, bb: 3 } });
  git({ cwd: work, args: ['remote', 'add', 'origin', bare] });
  git({ cwd: work, args: ['push', '-q', 'origin', 'develop', '--tags'] });

  return { url: `file://${bare}`, sha: git({ cwd: work, args: ['rev-parse', 'HEAD'] }) };
};

/** The source as atlas pulls it: a partial clone with no blobs, and a sparse checkout of `.agents` and the version folders. */
const pulled = (opts: { url: string; sha: string }) => {
  const gitDir = join(makeTempDirectory({ prefix: 'atlas-blobs-clone-' }), 'git');
  const checkout = makeTempDirectory({ prefix: 'atlas-blobs-checkout-' });

  GitRepository.updateClone({ url: opts.url, gitDir, sha: opts.sha });
  GitRepository.sparseCheckout({ gitDir, directory: checkout, sha: opts.sha, paths: ['.agents'] });

  const project = ProjectConfig.toAtlasProject({
    root: checkout,
    manifest: JSON.parse(readFileSync(join(checkout, '.agents', 'vulcan.manifest.json'), 'utf8')),
  });

  GitRepository.setSparsePaths({
    directory: checkout,
    paths: ['.agents', ...FolderBlobs.directoriesAt({ gitDir, sha: opts.sha, folder: 'changes' })],
  });

  return { gitDir, checkout, project };
};

const planOf = async (opts: {
  project: ReturnType<typeof pulled>['project'];
  from: string;
  to: string;
}) => {
  const result = await MigratePlan.plans({
    releases: new ReleaseStore({
      table: ReleaseCompute.compute({ project: opts.project }),
      folderHistory: new FolderHistory({ project: opts.project }),
      codemodPackages: ['@x/kernel'],
    }),
    app: makeTempDirectory({ prefix: 'atlas-blobs-app-' }),
    package: '@x/kernel',
    from: opts.from,
    to: opts.to,
  });

  return result.plans[0];
};

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('a source cloned without blobs', () => {
  test('before its blobs are fetched, the plan says it read an earlier tag, is degraded, and apply refuses it', async () => {
    const source = remote();
    const { project, checkout } = pulled(source);
    const plan = await planOf({ project, from: '0.4.5-15', to: '0.4.5-16' });

    expect(plan.degraded).toBe(true);
    expect(plan.note).toContain('could not be read');

    const err: string[] = [];
    const code = MigrateApply.run({
      result: { app: checkout, plans: [plan], skipped: [], unserved: [] },
      force: false,
      out: () => {
        return undefined;
      },
      err: (text) => {
        return err.push(text);
      },
    });

    expect(code).toBe(1);
    expect(err.join('')).toContain('the folder state could not be read exactly');
  });

  test('C11: after the pull-time prefetch the same plan is exact, and equals the one of a full clone', async () => {
    const source = remote();
    const { gitDir, project } = pulled(source);
    const outcome = FolderBlobs.prefetch({ project, gitDir, url: source.url, sha: source.sha });
    const plan = await planOf({ project, from: '0.4.5-15', to: '0.4.5-16' });

    expect(outcome.error).toBeUndefined();
    expect(outcome.fetched).toBeGreaterThan(0);
    expect(plan.degraded).toBeUndefined();
    expect(
      plan.steps.map((step) => {
        return `${step.direction}:${step.id}`;
      }),
    ).toEqual(['downgrade:bb', 'upgrade:bb']);
  });

  test('a prefetch that cannot reach the remote reports it and throws nothing', () => {
    const source = remote();
    const { gitDir, project } = pulled(source);
    const outcome = FolderBlobs.prefetch({
      project,
      gitDir,
      url: 'file:///nowhere/at/all.git',
      sha: source.sha,
    });

    expect(outcome.error).toBeDefined();

    stderr.claim({
      parts: [
        '[FolderBlobs] the changelog blobs of the release tags were not fetched',
        "git fetch exited 128: fatal: '/nowhere/at/all.git' does not appear",
      ],
    });
  });
});

describe('FolderBlobs.prefetch does not throw and does not run on an old git', () => {
  test('a clone that is not there is an outcome, never an exception', () => {
    const source = remote();
    const { project } = pulled(source);
    const outcome = FolderBlobs.prefetch({
      project,
      gitDir: join(makeTempDirectory({ prefix: 'atlas-blobs-none-' }), 'absent'),
      url: source.url,
      sha: source.sha,
    });

    expect(outcome.fetched).toBe(0);
    expect(outcome.error).toContain('git ls-tree');

    stderr.claim({
      parts: [
        '[FolderBlobs] the changelog blobs of the release tags were not fetched',
        'git ls-tree ENOENT',
      ],
    });
  });

  test('a git older than 2.44 fetches nothing: its cat-file would fetch a missing blob by itself', () => {
    const source = remote();
    const { gitDir, project } = pulled(source);
    const spy = spyOn(GitLocal, 'refusesLazyFetch').mockReturnValue(false);

    try {
      const outcome = FolderBlobs.prefetch({ project, gitDir, url: source.url, sha: source.sha });

      expect(outcome.fetched).toBe(0);
      expect(outcome.error).toContain('older than 2.44');
    } finally {
      spy.mockRestore();
    }

    stderr.claim({
      parts: [
        '[FolderBlobs] the changelog blobs of the release tags were not fetched',
        'this git is older than 2.44',
      ],
    });
  });
});
