import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { AtlasTimeouts } from '#src/common/constants';
import { SourceCache, SourceResolver } from '#src/sources/index';
import {
  makeSourceRepository,
  makeTempDirectory,
  NO_REGISTRY,
  TEMP_DIRECTORIES,
} from './source-repo.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';
import { SymbolFetches } from './symbol-fetches.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterAll(() => {
  for (const directory of TEMP_DIRECTORIES) {
    rmSync(directory, { recursive: true, force: true });
  }
});

let cacheDir: string;

beforeEach(() => {
  cacheDir = makeTempDirectory({ prefix: 'atlas-cache-' });
  process.env.VULCAN_NPM_REGISTRY = NO_REGISTRY;
});

afterEach(() => {
  delete process.env.VULCAN_NPM_REGISTRY;
});

const SHIPPED_REF_LOOKUP_MS = AtlasTimeouts.REF_LOOKUP_MS;

/** The bound the test runs with, so it does not wait out the shipped one. */
const REF_LOOKUP_MS = 1_000;

/** That bound, and room for the cached start after it. */
const REF_LOOKUP_BOUND_MS = 6_000;

/** A host that accepts a connection and never answers - the hang no remote call may wait out. */
const listenSilently = () => {
  return Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      data: () => {
        return undefined;
      },
    },
  });
};

let fetches: SymbolFetches;

beforeEach(() => {
  fetches = SymbolFetches.watch();
});

afterEach(() => {
  fetches.restore();
});

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

test(
  'a remote that never answers falls back to the newest cache within the ref lookup bound',
  async () => {
    const source = makeSourceRepository();
    const cwd = makeTempDirectory({ prefix: 'atlas-consumer-' });
    const [cached] = await SourceResolver.resolve({
      cwd,
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    const silent = listenSilently();
    const repo = `https://127.0.0.1:${silent.port}/acme/source.git`;

    // The same cache, under the silent host's name: the remote is all that changed.
    mkdirSync(dirname(SourceCache.cacheRootOf({ repo, cacheBase: cacheDir })), { recursive: true });
    renameSync(
      SourceCache.cacheRootOf({ repo: source.url, cacheBase: cacheDir }),
      SourceCache.cacheRootOf({ repo, cacheBase: cacheDir }),
    );

    expect(SHIPPED_REF_LOOKUP_MS).toBe(10_000);
    Object.defineProperty(AtlasTimeouts, 'REF_LOOKUP_MS', { value: REF_LOOKUP_MS });

    const started = Date.now();

    try {
      const [offline] = await SourceResolver.resolve({
        cwd,
        cacheDir,
        sources: [{ name: 'src', repo, ref: 'develop' }],
      });

      expect(offline.mode).toBe('offline-cache');
      expect(offline.sha).toBe(cached.sha);
      expect(Date.now() - started).toBeLessThan(REF_LOOKUP_BOUND_MS);
    } finally {
      silent.stop(true);
      Object.defineProperty(AtlasTimeouts, 'REF_LOOKUP_MS', { value: SHIPPED_REF_LOOKUP_MS });
    }

    await fetches.claimUnfetched({ stderr });
    stderr.claim({
      parts: [
        '[GitRepository.lsRemote] the remote could not be asked',
        'git ls-remote exited on a timeout',
      ],
    });
  },
  { timeout: 40_000 },
);
