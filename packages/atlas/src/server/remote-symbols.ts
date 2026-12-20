import type { IPackageMapEntry } from '#src/common/package-map';
import type { IAtlasProject } from '#src/common/project-config';
import { InstalledPackages } from '#src/sources/installed';
import type { IInstalledCopy } from '#src/sources/installed';
import { SymbolCompute, SymbolStore } from '#src/symbols/index';
import type { ISymbolOrigin, ISymbolRecord } from '#src/symbols/index';
import { isAbsolute, relative } from 'node:path';

/** What the symbols of a source need to know of its releases: the newest one. */
interface INewestRelease {
  newestOf(opts: { package: string }): { version: string } | undefined;
}

interface IRemoteSymbolsOptions {
  /** The source project: the packages whose symbols are served. */
  project: IAtlasProject;
  /** The consumer's root: where `node_modules` of the app, and of each package it declares, is looked at. */
  cwd: string;
  cacheBase: string;
  releases: INewestRelease;
}

/**
 * The symbols of a remote source (D2): what the app installed of each package, the exact version it runs, else the
 * newest release npm published, which the pull cached. Resolved against the disk on every question's fingerprint, not
 * once: an install that moves while the server runs (a bump, a `bun install`) is read on the next question.
 */
export class RemoteSymbols {
  /** The first copy at a root, by the real `node_modules/<name>` path: never the package store, never a throwaway tree. */
  private static installedOf(opts: {
    roots: string[];
    name: string;
  }): Required<IInstalledCopy> | undefined {
    const [first] = InstalledPackages.copiesOf(opts);

    return first?.version === undefined
      ? undefined
      : { directory: first.directory, version: first.version };
  }

  private static pathOf(opts: { cwd: string; directory: string }): string {
    const inside = relative(opts.cwd, opts.directory);

    return inside.startsWith('..') || isAbsolute(inside) ? opts.directory : inside;
  }

  static async symbolsOf(opts: IRemoteSymbolsOptions): Promise<ISymbolRecord[]> {
    const roots = InstalledPackages.installRootsOf({ cwd: opts.cwd });
    const live = opts.project.packages.filter((entry) => {
      return !entry.retired;
    });
    const perPackage = await Promise.all(
      live.map(async (entry): Promise<ISymbolRecord[]> => {
        const installed = RemoteSymbols.installedOf({ roots, name: entry.name });

        if (installed !== undefined) {
          const origin: ISymbolOrigin = {
            version: installed.version,
            installedAt: RemoteSymbols.pathOf({ cwd: opts.cwd, directory: installed.directory }),
          };
          const symbols = await SymbolCompute.symbolsOfInstalled({
            directory: installed.directory,
            cacheBase: opts.cacheBase,
          });

          return symbols.map((record) => {
            return { ...record, origin };
          });
        }

        const version = opts.releases.newestOf({ package: entry.name })?.version;

        return version === undefined
          ? []
          : (
              SymbolCompute.cached({ name: entry.name, version, cacheBase: opts.cacheBase }) ?? []
            ).map((record) => {
              return { ...record, origin: { version } };
            });
      }),
    );

    return perPackage.flat();
  }

  /** What the symbols were read from: the copy and version each package resolves to now. A new value loads them again. */
  static fingerprintOf(opts: IRemoteSymbolsOptions): string {
    const roots = InstalledPackages.installRootsOf({ cwd: opts.cwd });

    return opts.project.packages
      .filter((entry) => {
        return !entry.retired;
      })
      .map((entry) => {
        const installed = RemoteSymbols.installedOf({ roots, name: entry.name });

        return installed === undefined
          ? `${entry.name}: npm ${opts.releases.newestOf({ package: entry.name })?.version ?? 'none'}`
          : `${entry.name}: ${installed.version} at ${installed.directory}`;
      })
      .join('\n');
  }

  static storeOf(opts: IRemoteSymbolsOptions & { packageMap: IPackageMapEntry[] }): SymbolStore {
    return new SymbolStore({
      load: async () => {
        const symbols = await RemoteSymbols.symbolsOf(opts);

        return { symbols, packageMap: opts.packageMap };
      },
      fingerprint: () => {
        return RemoteSymbols.fingerprintOf(opts);
      },
      emptyReason: 'none of its packages is installed here or on npm',
    });
  }
}
