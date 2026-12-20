import { AtlasTimeouts } from '#src/common/constants';
import { AtlasLimits, BoundedBody } from '#src/common/limits';
import { PackageEntries } from '#src/common/package-entries';
import { ProjectConfig } from '#src/common/project-config';
import type { IAtlasProject } from '#src/common/project-config';
import { VulcanError } from '@venizia/vulcan-okf';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { ISymbolRecord } from './common/index.ts';
import { AtlasSymbols } from './generator.ts';

/** The cache layout this atlas reads and writes (V4); a cache from another layout is never read. */
const SYMBOLS_SCHEMA_VERSION = 5;

const DEFAULT_REGISTRY = 'https://registry.npmjs.org';

/** The characters a semver version is spelled with - never a `/`. */
const CACHEABLE_VERSION = /^[0-9A-Za-z.+-]+$/;

interface ISymbolsCache {
  schemaVersion: number;
  name: string;
  version: string;
  symbols: ISymbolRecord[];
}

/** `<cacheBase>/atlas/v1/symbols` - a published version never changes, so it never expires. */
const symbolsDirectoryOf = (opts: { cacheBase: string }): string => {
  return join(opts.cacheBase, 'atlas', 'v1', 'symbols');
};

/**
 * `@scope+name@version.json`: `+` is in no npm name, so two names never share a file. A name or a
 * version read from a fetched source is checked first - neither may carry a path out of the cache.
 */
const cacheFileOf = (opts: { name: string; version: string; cacheBase: string }): string => {
  if (!ProjectConfig.isNpmPackageName({ name: opts.name })) {
    throw VulcanError.of({ message: `atlas: '${opts.name}' is not an npm package name` });
  }

  if (!CACHEABLE_VERSION.test(opts.version)) {
    throw VulcanError.of({ message: `atlas: '${opts.version}' is not a version` });
  }

  return join(symbolsDirectoryOf(opts), `${opts.name.replace('/', '+')}@${opts.version}.json`);
};

const writeCache = (opts: {
  name: string;
  version: string;
  symbols: ISymbolRecord[];
  cacheBase: string;
}): void => {
  const file = cacheFileOf(opts);
  const { name, version, symbols } = opts;
  const cache: ISymbolsCache = { schemaVersion: SYMBOLS_SCHEMA_VERSION, name, version, symbols };

  mkdirSync(symbolsDirectoryOf(opts), { recursive: true });
  // Written whole, then moved into place: a reader never sees half a file.
  writeFileSync(`${file}.partial`, JSON.stringify(cache));
  renameSync(`${file}.partial`, file);
};

const DECLARATIONS = new Bun.Glob('**/*.d.{ts,mts,cts}');

const TYPESCRIPT = new Bun.Glob('**/*.{ts,mts,cts}');

const DECLARATION_FILE = /\.d\.[cm]?ts$/;

export class SymbolCompute {
  /** The cached symbols of `name@version`, or `undefined` when no pull or install has read them yet. */
  static cached(opts: {
    name: string;
    version: string;
    cacheBase: string;
  }): ISymbolRecord[] | undefined {
    const file = cacheFileOf(opts);

    if (!existsSync(file)) {
      return undefined;
    }

    const cache: ISymbolsCache = JSON.parse(readFileSync(file, 'utf8'));

    return cache.schemaVersion === SYMBOLS_SCHEMA_VERSION ? cache.symbols : undefined;
  }

  /**
   * Project Contract v1, D2: the symbols of an installed package, read from its own declaration files -
   * the exact version the consumer runs, with no network. Cached by `name@version`.
   */
  static async symbolsOfInstalled(opts: {
    directory: string;
    cacheBase: string;
  }): Promise<ISymbolRecord[]> {
    const { name, version }: { name: string; version: string } = JSON.parse(
      readFileSync(join(opts.directory, 'package.json'), 'utf8'),
    );
    const cached = SymbolCompute.cached({ name, version, cacheBase: opts.cacheBase });

    if (cached !== undefined) {
      return cached;
    }

    const symbols = await AtlasSymbols.recordsOf({
      repoRoot: opts.directory,
      packages: [PackageEntries.readDirectory({ directory: opts.directory })],
    });

    writeCache({ name, version, symbols, cacheBase: opts.cacheBase });

    return symbols;
  }

  /**
   * The symbols of a version nobody installed here: its npm tarball, fetched once, unpacked, read and
   * cached by `name@version`. `VULCAN_NPM_REGISTRY` points at another registry.
   */
  static async symbolsOfPublished(opts: {
    name: string;
    version: string;
    cacheBase: string;
  }): Promise<ISymbolRecord[]> {
    const cached = SymbolCompute.cached(opts);

    if (cached !== undefined) {
      return cached;
    }

    const registry = (process.env.VULCAN_NPM_REGISTRY ?? DEFAULT_REGISTRY).replace(/\/+$/, '');
    const base = opts.name.split('/').pop() ?? opts.name;
    const response = await fetch(`${registry}/${opts.name}/-/${base}-${opts.version}.tgz`, {
      signal: AbortSignal.timeout(AtlasTimeouts.DOWNLOAD_MS),
    });

    if (!response.ok) {
      throw VulcanError.of({
        message: `atlas: no npm tarball for ${opts.name}@${opts.version} (${response.status})`,
      });
    }

    const scratch = join(opts.cacheBase, 'tmp');

    mkdirSync(scratch, { recursive: true });

    const work = mkdtempSync(join(scratch, 'atlas-tarball-'));

    try {
      const tarball = join(work, 'package.tgz');

      const cap = AtlasLimits.downloadBytes();
      const result = await BoundedBody.read({ response, cap });

      if (result === undefined) {
        throw VulcanError.of({
          message: `atlas: the npm tarball of ${opts.name}@${opts.version} is over knowledge.atlas.limits.download (${cap} bytes) - raise it in the vulcan config if the package is meant to be that large`,
        });
      }

      writeFileSync(tarball, result);

      const unpacked = spawnSync('tar', ['-xzf', tarball, '-C', work], { encoding: 'utf8' });

      if (unpacked.status !== 0) {
        throw VulcanError.of({
          message: `atlas: could not unpack ${opts.name}@${opts.version}: ${unpacked.stderr}`,
        });
      }

      const symbols = await SymbolCompute.symbolsOfInstalled({
        directory: join(work, 'package'),
        cacheBase: opts.cacheBase,
      });

      return symbols;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /**
   * Repo mode's fingerprint (D2): how many declaration files the live packages hold, and for a package that
   * publishes its TypeScript source, how many `.ts` files sit below each source entry's folder, with the newest
   * mtime and the total size of them all. A rebuild or an edit moves it - a changed signature changes the size
   * or the mtime - so the symbol store reads the exports again instead of serving the last read until a restart.
   */
  static declarationsFingerprintOf(opts: { project: IAtlasProject }): string {
    let count = 0;
    let newestMtimeMs = 0;
    let totalBytes = 0;

    const scan = (folder: string, glob: Bun.Glob): void => {
      if (!existsSync(folder)) {
        return;
      }

      const relativePaths = glob.scanSync({ cwd: folder });

      for (const relativePath of relativePaths) {
        if (relativePath.split('/').includes('node_modules')) {
          continue;
        }

        const { mtimeMs, size } = statSync(join(folder, relativePath));

        count += 1;
        newestMtimeMs = Math.max(newestMtimeMs, mtimeMs);
        totalBytes += size;
      }
    };

    const activePackages = opts.project.packages.filter((item) => {
      return !item.retired;
    });

    for (const entry of activePackages) {
      const directory = join(opts.project.root, entry.path);

      if (!existsSync(directory)) {
        continue;
      }

      scan(directory, DECLARATIONS);

      if (existsSync(join(directory, 'package.json'))) {
        const { entries } = PackageEntries.readDirectory({ directory, withSource: true });
        const sources = entries.filter((item) => {
          return !DECLARATION_FILE.test(item.file);
        });

        const sourceFolders = new Set(
          sources.map((item) => {
            return dirname(item.file);
          }),
        );

        for (const folder of sourceFolders) {
          scan(folder, TYPESCRIPT);
        }
      }
    }

    return `${count}:${newestMtimeMs}:${totalBytes}`;
  }

  /** Repo mode: the project's own live packages, read from their built declarations - never cached. */
  static async symbolsOfRepository(opts: {
    project: IAtlasProject;
    /** Read an entry that points at a TypeScript source too: its records have a doc and a signature, no declaration text. */
    withSource?: boolean;
  }): Promise<ISymbolRecord[]> {
    const packages = opts.project.packages
      .filter((entry) => {
        return !entry.retired && existsSync(join(opts.project.root, entry.path, 'package.json'));
      })
      .map((entry) => {
        return PackageEntries.readDirectory({
          directory: join(opts.project.root, entry.path),
          name: entry.dir,
          withSource: opts.withSource,
        });
      });

    return packages.length === 0
      ? []
      : AtlasSymbols.recordsOf({ repoRoot: opts.project.root, packages });
  }
}
