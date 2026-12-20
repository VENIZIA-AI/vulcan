import { VulcanError } from '@venizia/vulcan-okf';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';

// The npm package name, not `AtlasConstants.SERVER_NAME` (`vulcan-atlas`, the bin/MCP server name) -
// this is what identifies the package directory itself, from its own `package.json`.
const PACKAGE_NAME = '@venizia/vulcan-atlas';

/** A `root`/`packageDirectory` pair that satisfies neither mode, or a malformed `--root` flag. */
export class ModeUsageError extends Error {}

/** `--root`'s value from `argv`, and whether the caller passed it explicitly (cwd is the fallback). */
interface IRootArgument {
  value: string;
  explicit: boolean;
}

interface IPackageManifest {
  name?: string;
  version?: string;
}

const readManifest = (opts: { directory: string }): IPackageManifest | undefined => {
  const manifestPath = join(opts.directory, 'package.json');

  if (!existsSync(manifestPath)) {
    return undefined;
  }

  return JSON.parse(readFileSync(manifestPath, 'utf8'));
};

const readPackageName = (opts: { directory: string }): string | undefined => {
  return readManifest(opts)?.name;
};

/** `startDirectory` and every directory above it, up to and including the filesystem root. */
const ancestorsOf = (opts: { startDirectory: string }): string[] => {
  const { root } = parse(opts.startDirectory);
  const chain = [opts.startDirectory];

  while (chain[chain.length - 1] !== root) {
    chain.push(dirname(chain[chain.length - 1]));
  }

  return chain;
};

export class ModeArguments {
  /** The located package's own `version` - read fresh so a release bump is never stale in the running server. */
  static readPackageVersion(opts: { directory: string }): string | undefined {
    return readManifest(opts)?.version;
  }

  /**
   * Walks up from `startDirectory` (source runs from `src/`, the built CLI from `dist/esm/` - a
   * fixed number of `..` segments is wrong for one of the two) until it finds the directory whose
   * `package.json` names this package. Never guesses from path shape; always reads and compares.
   */
  static findPackageDirectory(opts: { startDirectory: string }): string {
    const found = ancestorsOf({ startDirectory: opts.startDirectory }).find((directory) => {
      return readPackageName({ directory }) === PACKAGE_NAME;
    });

    if (!found) {
      throw VulcanError.of({
        message: `[ModeArguments.findPackageDirectory] no ${PACKAGE_NAME} package.json found | started at: ${opts.startDirectory}`,
      });
    }

    return found;
  }

  /**
   * A flag's value in both spellings (`--name value`, `--name=value`); `undefined` when absent. Throws on a flag
   * with no value, and on an empty `--name=` unless `allowEmpty` is set.
   */
  static readFlag(opts: {
    argv: string[];
    name: string;
    allowEmpty?: boolean;
  }): string | undefined {
    const prefix = `${opts.name}=`;
    const joined = opts.argv.find((argument) => {
      return argument.startsWith(prefix);
    });

    if (joined !== undefined) {
      const value = joined.slice(prefix.length);

      if (value.length === 0 && !opts.allowEmpty) {
        throw new ModeUsageError(`${opts.name} requires a value`);
      }

      return value;
    }

    const index = opts.argv.indexOf(opts.name);

    if (index === -1) {
      return undefined;
    }

    const value = opts.argv[index + 1];

    if (value === undefined || value.startsWith('--')) {
      throw new ModeUsageError(`${opts.name} requires a value`);
    }

    return value;
  }

  /** `--root`'s value from `argv`; cwd when absent. Throws when the flag is present with no value. */
  static readRoot(opts: { argv: string[] }): IRootArgument {
    const value = ModeArguments.readFlag({ argv: opts.argv, name: '--root' });

    return value === undefined
      ? { value: process.cwd(), explicit: false }
      : { value, explicit: true };
  }

  /** `--cache-dir`'s value from `argv`; `undefined` when absent, so the project's `.agents/local/cache` applies. */
  static readCacheDir(opts: { argv: string[] }): string | undefined {
    return ModeArguments.readFlag({ argv: opts.argv, name: '--cache-dir' });
  }
}
