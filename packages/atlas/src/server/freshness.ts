import { Chunker, CorpusExclusion, CorpusLoader } from '#src/corpus/index';
import type { ICorpusRoot } from '#src/corpus/index';
import { ChunkStore } from '#src/search/store';
import { BaseHelper } from '#src/common/helper';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Total `.md` files, newest mtime, and total bytes across every corpus root - catches a same-count content swap that preserves mtime; a pure rename stays invisible. */
interface ICorpusFingerprint {
  count: number;
  newestMtimeMs: number;
  totalBytes: number;
}

/** One glob walk per root; `statSync` runs only for files already known to belong to the corpus. */
const fingerprintOf = (opts: { roots: ICorpusRoot[] }): ICorpusFingerprint => {
  let count = 0;
  let newestMtimeMs = 0;
  let totalBytes = 0;

  // A declared root that does not exist yet - no changelog written - counts as empty, so the walk
  // sees it the moment it appears.
  const existingRoots = opts.roots.filter((entry) => {
    return existsSync(entry.directory);
  });

  for (const root of existingRoots) {
    const exclude = root.exclude ?? [];
    const relativePaths = new Bun.Glob('**/*.md').scanSync({ cwd: root.directory });

    for (const relativePath of relativePaths) {
      if (CorpusExclusion.isExcluded({ relativePath, exclude })) {
        continue;
      }

      count += 1;
      const { mtimeMs, size } = statSync(join(root.directory, relativePath));

      newestMtimeMs = Math.max(newestMtimeMs, mtimeMs);
      totalBytes += size;
    }
  }

  return { count, newestMtimeMs, totalBytes };
};

const sameFingerprint = (opts: {
  left: ICorpusFingerprint;
  right: ICorpusFingerprint;
}): boolean => {
  return (
    opts.left.count === opts.right.count &&
    opts.left.newestMtimeMs === opts.right.newestMtimeMs &&
    opts.left.totalBytes === opts.right.totalBytes
  );
};

const buildStore = (opts: { roots: ICorpusRoot[] }): ChunkStore => {
  const chunker = Chunker.getInstance();
  const documents = CorpusLoader.getInstance().load({ roots: opts.roots });

  const store = new ChunkStore();

  store.add({
    chunks: documents.flatMap((document) => {
      return chunker.chunk({ document });
    }),
  });

  return store;
};

/**
 * Keeps one `ChunkStore` current for `roots`: it fingerprints before every `getStore()` and rebuilds
 * when the fingerprint moved.
 */
export class FreshnessGuard extends BaseHelper {
  private readonly roots: ICorpusRoot[];
  private store: ChunkStore;
  private lastFingerprint: ICorpusFingerprint;

  constructor(opts: { roots: ICorpusRoot[] }) {
    super({ scope: FreshnessGuard.name });

    this.roots = opts.roots;
    this.lastFingerprint = this.fingerprint();
    this.store = buildStore({ roots: this.roots });
  }

  /** The corpus fingerprint right now - one glob walk per root, no rebuild. */
  fingerprint(): ICorpusFingerprint {
    return fingerprintOf({ roots: this.roots });
  }

  /** The current store; rebuilds first when the fingerprint has moved since the last call. */
  getStore(): ChunkStore {
    const next = this.fingerprint();

    if (sameFingerprint({ left: this.lastFingerprint, right: next })) {
      return this.store;
    }

    const startedAt = performance.now();
    const stale = this.store;

    this.store = buildStore({ roots: this.roots });
    this.lastFingerprint = next;
    stale.close();

    this.logger
      .for('getStore')
      .info(`rebuilt the index | ms: ${(performance.now() - startedAt).toFixed(1)}`);

    return this.store;
  }
}
