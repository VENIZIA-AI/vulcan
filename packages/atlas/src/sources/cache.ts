import { join, resolve } from 'node:path';

/** The cache layout this atlas reads and writes (V2): a layout from another version is never read. */
const CACHE_LAYOUT = 'v1';

/** A path segment as a directory name: nothing outside `[\w.-]`, and never `.` or `..`. */
const segmentOf = (opts: { segment: string }): string => {
  const cleaned = opts.segment.replace(/[^\w.-]/g, '_');

  return cleaned === '.' || cleaned === '..' ? '_' : cleaned;
};

/** Where atlas keeps what it fetches, inside the project: nothing is written outside the project directory. */
export const DEFAULT_CACHE_DIRECTORY = '.agents/local/cache';

export class SourceCache {
  /** `owner/repo` is GitHub's; anything with a scheme (or a path) is a git URL as given. */
  static urlOf(opts: { repo: string }): string {
    return /^[\w.-]+\/[\w.-]+$/.test(opts.repo) ? `https://github.com/${opts.repo}.git` : opts.repo;
  }

  /**
   * The cache base: `cacheDir` (absolute, or relative to `cwd`) or `<cwd>/.agents/local/cache`. Outside
   * a project `cwd` is still where the cache goes, so atlas never writes to a home or config folder.
   */
  static cacheBaseOf(opts: { cwd: string; cacheDir?: string }): string {
    return resolve(opts.cwd, opts.cacheDir ?? DEFAULT_CACHE_DIRECTORY);
  }

  /**
   * `<cacheBase>/atlas/v1/<host>/<path>/`: every segment of the
   * repository's path, so two repositories never share one - GitHub's reads `<host>/<owner>/<repo>`.
   * `git/` holds one partial clone, `<sha>/` a sparse checkout of that commit, `<sha>.atlas/` what the
   * pull built for it.
   */
  static cacheRootOf(opts: { repo: string; cacheBase: string }): string {
    const url = SourceCache.urlOf(opts);
    const withScheme = /^[a-z][\w+.-]*:\/\/(?:[^@/]+@)?([^/]*)(.*)$/i.exec(url);
    const scpLike = withScheme === null ? /^(?:[^@/]+@)?([^/:]+):(.*)$/.exec(url) : null;
    const isFile = url.startsWith('file://');
    const host = isFile ? 'file' : (withScheme?.[1] ?? scpLike?.[1] ?? '') || 'local';
    const path = isFile ? url.slice('file://'.length) : (withScheme?.[2] ?? scpLike?.[2] ?? url);
    const segments = path
      .replace(/\.git\/?$/, '')
      .split('/')
      .filter((segment) => {
        return segment.length > 0;
      })
      .map((segment) => {
        return segmentOf({ segment });
      });

    return join(opts.cacheBase, 'atlas', CACHE_LAYOUT, segmentOf({ segment: host }), ...segments);
  }

  static checkoutOf(opts: { cacheRoot: string; sha: string }): string {
    return join(opts.cacheRoot, opts.sha);
  }

  static artifactsOf(opts: { cacheRoot: string; sha: string }): string {
    return join(opts.cacheRoot, `${opts.sha}.atlas`);
  }
}
