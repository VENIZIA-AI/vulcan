import { TextValue } from '#src/common/text';
import { RpcError, RpcErrorCodes } from '#src/protocol/common/index';

/** One package as the generated tables record it: its directory, its npm name, its other names. */
export interface IPackageMapEntry {
  dir: string;
  name: string;
  aliases: string[];
}

const unscopedOf = (opts: { name: string }): string => {
  return opts.name.replace(/^@[^/]+\//, '');
};

export class PackageMap {
  /** The sorted, distinct directories the values name; a value that names none is left out. */
  static directoriesOf(opts: { values: string[]; packages: IPackageMapEntry[] }): string[] {
    const resolved = opts.values
      .map((value) => {
        return PackageMap.directoryOf({ value, packages: opts.packages });
      })
      .filter((name): name is string => {
        return name !== undefined;
      });

    return [...new Set(resolved)].sort((left, right) => {
      return TextValue.compare({ left, right });
    });
  }

  /**
   * The directory a value names, or `undefined`: by npm name, by that name without its scope, or by
   * directory first, then by alias. Backticks and surrounding space are ignored; the match is exact,
   * so a table cell of prose never resolves to a package by accident.
   */
  static directoryOf(opts: { value: string; packages: IPackageMapEntry[] }): string | undefined {
    const cleaned = opts.value.replace(/`/g, '').trim();
    const named = opts.packages.find((entry) => {
      return (
        entry.name === cleaned ||
        unscopedOf({ name: entry.name }) === cleaned ||
        entry.dir === cleaned
      );
    });

    return (
      named?.dir ??
      opts.packages.find((entry) => {
        return entry.aliases.includes(cleaned);
      })?.dir
    );
  }

  /**
   * A package a tool was asked about, as its npm name - the identity every result carries (Project
   * Contract v1, C2): by npm name, by that name without its scope, by directory or by alias,
   * case-blind. A value the map does not know comes back as given, trimmed.
   */
  static packageOfQuery(opts: { value: string; packageMap: IPackageMapEntry[] }): string {
    const wanted = opts.value.trim();
    const lowered = opts.packageMap.map((entry) => {
      return {
        dir: entry.dir,
        name: entry.name.toLowerCase(),
        aliases: entry.aliases.map((alias) => {
          return alias.toLowerCase();
        }),
      };
    });
    const dir = PackageMap.directoryOf({ value: wanted.toLowerCase(), packages: lowered });

    return (
      opts.packageMap.find((entry) => {
        return entry.dir === dir;
      })?.name ?? wanted
    );
  }

  /** A table key (a directory) as its npm name; a table without a map keeps its keys. */
  static packageOfDirectory(opts: { dir: string; packageMap: IPackageMapEntry[] }): string {
    return (
      opts.packageMap.find((entry) => {
        return entry.dir === opts.dir;
      })?.name ?? opts.dir
    );
  }

  /**
   * A package asked about across every source atlas serves: the one source that knows it, with its
   * npm name. A directory or an alias two sources share is ambiguous - the error lists the npm names,
   * which never collide.
   */
  static packageAcrossSources(opts: {
    value: string;
    sources: { source: string; packageMap: IPackageMapEntry[] }[];
  }): { source: string; name: string } | undefined {
    const matches = opts.sources.flatMap(({ source, packageMap }) => {
      const name = PackageMap.packageOfQuery({ value: opts.value, packageMap });

      return packageMap.some((entry) => {
        return entry.name === name;
      })
        ? [{ source, name }]
        : [];
    });

    if (matches.length > 1) {
      throw new RpcError({
        code: RpcErrorCodes.INVALID_PARAMS,
        message: `'${opts.value}' names a package in more than one source - ask by npm name: ${matches
          .map((match) => {
            return `${match.name} (${match.source})`;
          })
          .join(', ')}`,
      });
    }

    return matches[0];
  }
}
