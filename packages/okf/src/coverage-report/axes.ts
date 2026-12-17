import { statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { OkfProject } from '../project/index.ts';

interface ICoverageAxis {
  name: string;
  items: string[];
  /** Each item's directory from the project root. */
  paths: Record<string, string>;
}

/** A `resource` as a key: no leading `./`, no trailing slash. */
const resourceKeyOf = (opts: { value: string }): string => {
  return opts.value.replace(/^\.\//, '').replace(/\/+$/, '');
};

export class CoverageAxes {
  /** The `resource` of every concept, as keys for `CoverageAxes.isItemCovered`; reserved files (index, log) cover nothing. */
  static resourceKeysOf(opts: {
    concepts: { resource: string; reserved: boolean }[];
  }): Set<string> {
    return new Set(
      opts.concepts
        .filter((concept) => {
          return !concept.reserved && concept.resource !== '';
        })
        .map((concept) => {
          return resourceKeyOf({ value: concept.resource });
        }),
    );
  }

  /**
   * THE coverage rule, shared by `coverage` and `check --strict`: an axis item is covered by a concept
   * at `/<axis>/<item>` (`ids`), or by any concept whose `resource` is the item's directory.
   */
  static isItemCovered(opts: {
    axis: ICoverageAxis;
    item: string;
    ids: Set<string>;
    resources: Set<string>;
  }): boolean {
    return (
      opts.ids.has(`/${opts.axis.name}/${opts.item}`) ||
      opts.resources.has(opts.axis.paths[opts.item] ?? opts.item)
    );
  }

  /**
   * The structural coverage axes (`okf.coverage`): each `path` globs directories under the root, and
   * every matched directory, minus the denylist, the axis's own `denylist` and its `exclude` globs, needs a concept at `<name>/<directory>.md` - or any
   * concept whose frontmatter `resource` is the directory (`paths` maps each item to it). A path that
   * matches no directory is a problem - an axis that covers nothing passes by accident.
   */
  static collect(): {
    axes: ICoverageAxis[];
    problems: string[];
  } {
    const project = OkfProject.read();
    const axes: ICoverageAxis[] = [];
    const problems: string[] = [];

    for (const axis of project.coverage) {
      const matched = [
        ...new Bun.Glob(axis.path).scanSync({ cwd: project.root, onlyFiles: false, dot: false }),
      ].filter((path) => {
        return statSync(join(project.root, path)).isDirectory();
      });

      if (matched.length === 0) {
        problems.push(`coverage: axis '${axis.name}' (${axis.path}) matches no directory`);
        continue;
      }

      const excluded = axis.exclude.map((pattern) => {
        return new Bun.Glob(pattern);
      });
      const kept = matched.filter((path) => {
        return (
          !project.denylist.has(basename(path)) &&
          !axis.denylist.includes(basename(path)) &&
          !excluded.some((glob) => {
            return glob.match(path);
          })
        );
      });

      if (kept.length === 0) {
        problems.push(
          `coverage: axis '${axis.name}' (${axis.path}) has no directory left after exclude/denylist`,
        );
        continue;
      }

      const items = [
        ...new Set(
          kept.map((path) => {
            return basename(path);
          }),
        ),
      ].sort();

      axes.push({
        name: axis.name,
        items,
        paths: Object.fromEntries(
          kept.map((path) => {
            return [basename(path), path];
          }),
        ),
      });
    }

    return { axes, problems };
  }
}
