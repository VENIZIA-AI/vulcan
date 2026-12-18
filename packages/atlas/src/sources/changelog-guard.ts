import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DATED_ENTRY, VersionFolders } from '#src/changelogs/version-folder';
import { VulcanError } from '@venizia/vulcan-okf';
import type { IAtlasProject } from '#src/common/project-config';
import type { IReleaseTable } from '#src/releases/index';

/**
 * A fetched source is not served with a release table that lost its changelog: the table is built from
 * git tags and the files of the changelog folder, and a checkout without those files gives releases
 * and no entry at all - a plan over it would read as an empty window. Refusing it keeps it out of the
 * cache, so the next start fetches again, and the notice names the reason. A folder a project declares
 * before it holds an entry is fine: only entries that exist - in the folder, or in the commit - count.
 */
export class ChangelogGuard {
  /**
   * The entries among `names`: a dated entry file, or a version folder `X.Y.Z` counted once. `holdsLog`
   * says whether a version folder holds its `log.md`; without it every version-named name counts.
   */
  static datedIn(opts: {
    names: string[];
    holdsLog?: (opts: { folder: string }) => boolean;
  }): number {
    return opts.names.filter((name) => {
      const last = name.split('/').pop() ?? name;

      if (DATED_ENTRY.test(last)) {
        return true;
      }

      return VersionFolders.isName({ name: last }) && (opts.holdsLog?.({ folder: name }) ?? true);
    }).length;
  }

  /** `committed` is how many dated entries the fetched commit holds in the folder, when git can say. */
  static check(opts: {
    project: IAtlasProject;
    releases: IReleaseTable;
    label: string;
    committed?: number;
  }): void {
    const directory = opts.project.knowledge.changelogs;

    // A folder whose log holds no item is a valid changelog (it yields no record), so the folders the table read count too.
    if (
      directory === undefined ||
      opts.releases.changelogs.length > 0 ||
      (opts.releases.versionFolders?.length ?? 0) > 0
    ) {
      return;
    }

    const shown = relative(opts.project.root, directory);
    const onDisk = existsSync(directory)
      ? ChangelogGuard.datedIn({
          names: readdirSync(directory),
          holdsLog: ({ folder }) => {
            return existsSync(join(directory, folder, 'log.md'));
          },
        })
      : 0;

    if (onDisk === 0 && (opts.committed ?? 0) > 0) {
      throw VulcanError.of({
        message: `atlas: ${opts.label} commits ${opts.committed} dated entries in ${shown}, but the checkout holds none, so its release table holds no changelog entry`,
      });
    }

    if (onDisk > 0) {
      throw VulcanError.of({
        message: `atlas: ${opts.label} has ${onDisk} dated entries in ${shown}, but its release table holds none`,
      });
    }
  }
}
