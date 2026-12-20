import { HookConstants } from './common/index.ts';

/** The files the guards read their policy from, as names a pattern can be matched against. */
export class ProtectedNames {
  /** The paths of `HookConstants.PROTECTED_FILES` as names, bar the installed package (its removal is left to `bun install`); a `*` of the list stands for the usual extensions. */
  static readonly FILES = HookConstants.PROTECTED_FILES.filter((pattern) => {
    return !pattern.startsWith('node_modules');
  }).flatMap((pattern) => {
    return pattern.endsWith('.*')
      ? ['mts', 'ts', 'js', 'mjs', 'cjs', 'json'].map((extension) => {
          return `${pattern.slice(0, -1)}${extension}`;
        })
      : [pattern];
  });

  /** Every protected name and every folder above one, lower case: what a pattern such as `.claude/*` may reach. */
  static readonly REACH = [
    ...new Set(
      ProtectedNames.FILES.flatMap((name) => {
        const parts = name.toLowerCase().split('/');

        return parts.map((_, index) => {
          return parts.slice(0, index + 1).join('/');
        });
      }),
    ),
  ];

  /** Each of `files` and every folder above one, lower case: the reach of the modules a config imports. */
  static reachOf(opts: { files: string[] }): string[] {
    return opts.files.flatMap((name) => {
      const parts = name.toLowerCase().split('/');

      return parts.map((_, index) => {
        return parts.slice(0, index + 1).join('/');
      });
    });
  }

  /** The last name of each of those, lower case: what `find -name` is matched against. */
  static readonly BASENAMES = [
    ...new Set(
      ProtectedNames.REACH.map((name) => {
        return name.slice(name.lastIndexOf('/') + 1);
      }),
    ),
  ];

  /** Whether a `find -name` pattern can match the name of a protected file, of a folder that holds one, or of a module the config imports. */
  static isNameReachable(opts: { pattern: string; configModules?: string[] }): boolean {
    const glob = new Bun.Glob(opts.pattern.toLowerCase());
    const modules = ProtectedNames.reachOf({ files: opts.configModules ?? [] }).map((name) => {
      return name.slice(name.lastIndexOf('/') + 1);
    });

    return [...ProtectedNames.BASENAMES, ...modules].some((name) => {
      return glob.match(name);
    });
  }
}
