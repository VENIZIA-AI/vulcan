import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PRUNE_DIRS } from '../common/config.ts';
import { OkfProject } from '../project/index.ts';

export class SourceScanner {
  static walkFiles(opts: { dir: string }): string[] {
    const { dir } = opts;

    const out: string[] = [];

    if (!existsSync(dir)) {
      return out;
    }

    const names = readdirSync(dir).sort();

    for (const name of names) {
      if (PRUNE_DIRS.has(name)) {
        continue;
      }

      const full = join(dir, name);

      if (statSync(full).isDirectory()) {
        out.push(...SourceScanner.walkFiles({ dir: full }));
        continue;
      }

      out.push(full);
    }

    return out;
  }

  static listDirs(opts: { dir: string }): string[] {
    const { dir } = opts;

    if (!existsSync(dir)) {
      return [];
    }

    return readdirSync(dir)
      .filter((name) => {
        return !PRUNE_DIRS.has(name) && statSync(join(dir, name)).isDirectory();
      })
      .sort();
  }

  static sourceFiles(opts: { dir: string }): string[] {
    return SourceScanner.walkFiles({ dir: opts.dir }).filter((file) => {
      return file.endsWith('.ts') && !file.endsWith('.d.ts');
    });
  }

  static repoRelative(opts: { path: string }): string {
    return relative(OkfProject.read().root, opts.path);
  }

  /**
   * The packages okf documents, by directory name: the configured live ones that exist on disk,
   * wherever they live (an application keeps them outside packages/); with none configured, every
   * directory under packages/. The denylist applies to both. Name order, not the configured release
   * order - okf's tables have always listed packages by name.
   */
  static listPackages(): { dir: string; path: string }[] {
    const project = OkfProject.read();
    const configured = project.packages
      .filter((entry) => {
        return !entry.retired && existsSync(entry.path);
      })
      .map((entry) => {
        return { dir: entry.dir, path: entry.path };
      });
    const listed =
      project.packages.length > 0
        ? configured
        : SourceScanner.listDirs({ dir: join(project.root, 'packages') }).map((dir) => {
            return {
              dir,
              path: join(project.root, 'packages', dir),
            };
          });

    return listed
      .filter((entry) => {
        return !project.denylist.has(entry.dir);
      })
      .sort((left, right) => {
        return left.dir < right.dir ? -1 : left.dir > right.dir ? 1 : 0;
      });
  }
}
