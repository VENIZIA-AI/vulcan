import { lstatSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';
import type { IAtlasProject } from '#src/common/project-config';
import type { IReleaseRecord, IReleaseTable } from '#src/releases/common/index';
import { ReleaseTemplate } from '#src/releases/template';
import { InstalledPackages } from './installed.ts';

type TPinDecision =
  | { pinned: true; tag: string; basis: string }
  | { pinned: false; reason: string };

interface IInstalled {
  name: string;
  dir: string;
  version: string;
  record: IReleaseRecord;
}

const NODE_MODULES = `${sep}node_modules${sep}`;

/** A package linked in from outside any node_modules (a `file:` or workspace link) is code under work, not a release. */
const isLinked = (opts: { directory: string }): boolean => {
  return (
    lstatSync(opts.directory).isSymbolicLink() &&
    !`${realpathSync(opts.directory)}${sep}`.includes(NODE_MODULES)
  );
};

/** The tag a release of `dir` at `version` carries, from the project's `tagPattern`; undefined when the template cannot name one. */
const tagOf = (opts: { template: string; dir: string; version: string }): string | undefined => {
  const tag = opts.template.replaceAll('<dir>', opts.dir).replaceAll('<version>', opts.version);

  // A placeholder left over (`<issue>`, `<date>`), or a name the template does not read back as this release.
  return /<[a-z]+>/.test(tag) ||
    ReleaseTemplate.compile({ template: opts.template }).exec(tag)?.groups?.version !== opts.version
    ? undefined
    : tag;
};

export class PinPolicy {
  /**
   * What the corpus of a source should be read at: the release tag of the newest installed package of
   * the source. "Newest" is by release order in the source's history, so the docs describe the latest
   * state of anything the project runs. Nothing is pinned when no package is installed, an installed one
   * is a link, or its version has no recorded release; the reason says which.
   */
  static decide(opts: {
    /** The directories whose node_modules may hold the packages: the root and each workspace app. */
    roots: string[];
    project: IAtlasProject;
    table: IReleaseTable;
  }): TPinDecision {
    const found: IInstalled[] = [];
    const problems: string[] = [];

    const activePackages = opts.project.packages.filter((item) => {
      return !item.retired;
    });

    for (const entry of activePackages) {
      const copies = InstalledPackages.copiesOf({
        roots: opts.roots,
        name: entry.name,
      });

      for (const { directory, version } of copies) {
        if (isLinked({ directory })) {
          problems.push(`${entry.name} is linked (a file: or workspace package), not a release`);
          continue;
        }

        const record = opts.table.releases[entry.dir]?.find((release) => {
          return release.version === version;
        });

        if (version === undefined || record === undefined) {
          problems.push(`no release of ${entry.name} ${version ?? '(no version)'} is recorded`);
          continue;
        }

        // The same version under two apps is one fact.
        if (
          !found.some((item) => {
            return item.name === entry.name && item.version === version;
          })
        ) {
          found.push({ name: entry.name, dir: entry.dir, version, record });
        }
      }
    }

    if (found.length === 0) {
      return {
        pinned: false,
        reason:
          problems.length === 0 ? 'none of its packages is installed here' : problems.join('; '),
      };
    }

    // Release order in the first-parent history; two releases of one order are told apart by date.
    const newest = found.reduce((best, item) => {
      return item.record.order > best.record.order ||
        (item.record.order === best.record.order && item.record.date > best.record.date)
        ? item
        : best;
    });
    // A release read through a legacy template carries its tag; any other is named by the current template.
    const tag =
      newest.record.tag ??
      tagOf({
        template: opts.project.tagPattern,
        dir: newest.dir,
        version: newest.version,
      });

    if (tag === undefined) {
      return {
        pinned: false,
        reason: `tagPattern ${opts.project.tagPattern} cannot name the tag of ${newest.name} ${newest.version}`,
      };
    }

    const others = found.filter((item) => {
      return item !== newest;
    });

    return {
      pinned: true,
      tag,
      basis: `installed ${newest.name} ${newest.version}${
        others.length === 0
          ? ''
          : ` (the newest of ${found
              .map((item) => {
                return `${item.name} ${item.version}`;
              })
              .join(', ')})`
      }`,
    };
  }
}
