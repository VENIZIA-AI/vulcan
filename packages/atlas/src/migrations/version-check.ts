import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRERELEASE_PART, VersionFolders, VersionSections } from '#src/changelogs/version-folder';
import type { IVersionFolder } from '#src/changelogs/version-folder';
import { CodemodRunner } from '#src/common/codemod-runner';
import type { IAtlasProject } from '#src/common/project-config';
import { TextValue } from '#src/common/text';
import type { IChangelogProblem } from './check.ts';

/**
 * The gate over the version folders `changelogs/<X.Y.Z>/{log.md, migration.yaml}`, from the files alone (no git):
 * what makes one valid, and the one-in-progress rule. The rules that need history are `ChangelogHistory`'s.
 */
export class VersionCheck {
  static readonly SUMMARY_MAX = 200;
  static readonly HIGHLIGHTS_MAX = 5;
  /** A folder of this many items or more needs at least this many highlights. */
  static readonly HIGHLIGHTS_MIN = 3;
  static readonly HIGHLIGHT_MAX = 110;

  static scan(opts: { project: IAtlasProject; codemods?: string[] }): IChangelogProblem[] {
    const { changelogs: directory } = opts.project.knowledge;

    if (directory === undefined) {
      return [];
    }

    const folders = VersionFolders.read({ directory });

    return [
      ...folders.flatMap((folder) => {
        return VersionCheck.folderProblems({
          names: opts.project.packages.map((entry) => {
            return entry.name;
          }),
          folder,
          codemods: opts.codemods,
          listLabel: CodemodRunner.listLabel({ command: opts.project.knowledge.codemodCommand }),
        });
      }),
      ...VersionCheck.progressProblems({ project: opts.project, folders }),
    ];
  }

  private static folderProblems(opts: {
    folder: IVersionFolder;
    codemods?: string[];
    listLabel: string;
    names: readonly string[];
  }): IChangelogProblem[] {
    const { folder } = opts;
    const problems: IChangelogProblem[] = [...folder.problems];

    const fail = ({ file, message }: { file: string; message: string }): void => {
      problems.push({ file: `${folder.name}/${file}`, message });
    };

    for (const item of folder.items) {
      const foreignNames = item.packages.filter((entry) => {
        return !opts.names.includes(entry);
      });

      for (const name of foreignNames) {
        fail({
          file: 'log.md',
          message: `'${item.id}' (line ${item.line}) names the package '${name}', which is not a package of this project: write its npm name`,
        });
      }
    }

    const owing = folder.items.filter((item) => {
      return VersionSections.OWING.includes(item.section);
    });
    const known = new Set(
      folder.items.map((item) => {
        return item.id;
      }),
    );

    for (const item of owing) {
      if (folder.blocks[item.id] === undefined) {
        fail({
          file: 'migration.yaml',
          message: `'${item.id}' is a ${item.section} item (log.md line ${item.line}) and needs a block: how an app upgrades and downgrades across it`,
        });
      }
    }

    const blockIds = Object.keys(folder.blocks);

    for (const id of blockIds) {
      if (!known.has(id)) {
        fail({ file: 'migration.yaml', message: `'${id}' has a block but no item in log.md` });
      } else if (
        !owing.some((item) => {
          return item.id === id;
        })
      ) {
        fail({
          file: 'migration.yaml',
          message: `'${id}' is not a Breaking or Deprecated item: it carries no block`,
        });
      }
    }

    // A released folder is frozen: it keeps the codemods it names even after the runner drops them.
    if (folder.released === undefined) {
      VersionCheck.codemodProblems({
        folder,
        codemods: opts.codemods,
        listLabel: opts.listLabel,
        fail,
      });
    }

    // A released folder is frozen: it owes none of what the version page reads, and keeps what it has.
    if (
      folder.released === undefined &&
      !folder.hasInvalidRelease &&
      !folder.unreadable.includes('frontmatter')
    ) {
      VersionCheck.readingProblems({ folder, fail });
    }

    return problems;
  }

  /**
   * What the version page of a folder in progress needs: a summary and highlights for its box, the steps of every
   * block for its upgrade guide, and a log that leaves the link to the guide to the page.
   */
  private static readingProblems(opts: {
    folder: IVersionFolder;
    fail: (opts: { file: string; message: string }) => void;
  }): void {
    const { folder, fail } = opts;
    const { summary, highlights } = folder;

    // A key that could not be read was reported once, when it was read.
    if (!folder.unreadable.includes('summary')) {
      if (summary === undefined || summary === '') {
        fail({
          file: 'log.md',
          message: `summary: write one sentence, at most ${VersionCheck.SUMMARY_MAX} characters, saying what the release is`,
        });
      } else if (summary.includes('\n')) {
        fail({ file: 'log.md', message: 'summary: must be one line' });
      } else if (summary.length > VersionCheck.SUMMARY_MAX) {
        fail({
          file: 'log.md',
          message: `summary: is ${summary.length} characters, at most ${VersionCheck.SUMMARY_MAX}`,
        });
      }
    }

    if (!folder.unreadable.includes('highlights')) {
      if (highlights === undefined || highlights.length === 0) {
        fail({
          file: 'log.md',
          message: `highlights: write between 1 and ${VersionCheck.HIGHLIGHTS_MAX} one-line highlights of the release`,
        });
      } else {
        if (highlights.length > VersionCheck.HIGHLIGHTS_MAX) {
          fail({
            file: 'log.md',
            message: `highlights: ${highlights.length} lines, at most ${VersionCheck.HIGHLIGHTS_MAX}`,
          });
        }

        if (
          folder.items.length >= VersionCheck.HIGHLIGHTS_MIN &&
          highlights.length < VersionCheck.HIGHLIGHTS_MIN
        ) {
          fail({
            file: 'log.md',
            message: `highlights: the folder holds ${folder.items.length} items, so at least ${VersionCheck.HIGHLIGHTS_MIN} highlights`,
          });
        }

        highlights.forEach((line, index) => {
          if (line === '' || line.includes('\n') || line.length > VersionCheck.HIGHLIGHT_MAX) {
            fail({
              file: 'log.md',
              message: `highlights: line ${index + 1} must be one non-empty line of at most ${VersionCheck.HIGHLIGHT_MAX} characters`,
            });
          }
        });
      }
    }

    const blockEntries = Object.entries(folder.blocks);

    for (const [id, block] of blockEntries) {
      if (!('steps' in block.upgrade)) {
        fail({
          file: 'migration.yaml',
          message: `'${id}' needs upgrade.steps: the ordered steps an app takes to upgrade`,
        });
      }
    }

    if (folder.intro.includes('migration.yaml')) {
      fail({
        file: 'log.md',
        message:
          'the opening paragraph names migration.yaml: the version page links its upgrade guide itself, so say nothing of the file',
      });
    }
  }

  private static codemodProblems(opts: {
    folder: IVersionFolder;
    codemods?: string[];
    listLabel: string;
    fail: (opts: { file: string; message: string }) => void;
  }): void {
    if (opts.codemods === undefined) {
      return;
    }

    const declaredBlocks = Object.entries(opts.folder.blocks);

    for (const [id, block] of declaredBlocks) {
      const codemod =
        typeof block === 'object' && block !== null && 'codemod' in block
          ? block.codemod
          : undefined;

      if (typeof codemod === 'string' && !opts.codemods.includes(codemod)) {
        opts.fail({
          file: 'migration.yaml',
          message: `'${id}' names codemod '${codemod}', which \`${opts.listLabel}\` does not offer`,
        });
      }
    }
  }

  /** At most one folder lacks `released:`; it is above every released one and is the stable the installable package heads to. */
  private static progressProblems(opts: {
    project: IAtlasProject;
    folders: IVersionFolder[];
  }): IChangelogProblem[] {
    const problems: IChangelogProblem[] = [];
    // A folder whose `released:` is not a date is already reported: it is neither released nor in progress.
    const open = opts.folders.filter((folder) => {
      return folder.released === undefined && !folder.hasInvalidRelease;
    });
    const released = opts.folders.filter((folder) => {
      return folder.released !== undefined;
    });

    if (open.length > 1) {
      problems.push({
        file: open
          .map((folder) => {
            return folder.name;
          })
          .join(', '),
        message:
          'more than one version folder has no `released:` date: only the line in progress may lack it',
      });
    }

    for (const folder of open) {
      for (const done of released) {
        if (Bun.semver.order(folder.name, done.name) <= 0) {
          problems.push({
            file: `${folder.name}/log.md`,
            message: `${folder.name} is in progress but ${done.name} is released and not older: a line in progress is above every released one`,
          });
        }
      }
    }

    const { found: heading, problem } = VersionCheck.installableStable({ project: opts.project });
    const isAdopted = VersionFolders.isName({ name: opts.project.knowledge.migrationFrom ?? '' });

    if (problem !== undefined && (opts.folders.length > 0 || isAdopted)) {
      problems.push(problem);
    }

    // A project that has not adopted the folders and has none owes nothing.
    if (heading === undefined || (opts.folders.length === 0 && !isAdopted)) {
      return problems;
    }

    // After a stable release the next line is the folder above it, not the same stable again.
    const isAhead =
      open.length === 1 &&
      !PRERELEASE_PART.test(heading.version) &&
      Bun.semver.order(open[0].name, heading.stable) > 0;

    if (open.length === 1 && open[0].name !== heading.stable && !isAhead) {
      problems.push({
        file: `${open[0].name}/log.md`,
        message: `the line in progress is ${open[0].name} but ${heading.name} is at ${heading.version}, heading to ${heading.stable}`,
      });
    }

    if (open.length === 0 && PRERELEASE_PART.test(heading.version)) {
      problems.push({
        file: `${heading.stable}/log.md`,
        message: `${heading.name} is at the prerelease ${heading.version}: its line ${heading.stable} needs a version folder`,
      });
    }

    return problems;
  }

  /**
   * The last live package of the project is the one users install; its `package.json` version says which stable the line
   * heads to. A file that cannot be read is a problem, not silence: the rule it feeds would otherwise pass.
   */
  private static installableStable(opts: { project: IAtlasProject }): {
    found?: { name: string; version: string; stable: string };
    problem?: IChangelogProblem;
  } {
    const installable = opts.project.packages
      .filter((entry) => {
        return !entry.retired;
      })
      .at(-1);

    if (installable === undefined) {
      return {};
    }

    const file = join(opts.project.root, installable.path, 'package.json');

    if (!existsSync(file)) {
      return {};
    }

    try {
      const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const version =
        typeof parsed === 'object' && parsed !== null && 'version' in parsed
          ? parsed.version
          : undefined;

      return typeof version === 'string'
        ? {
            found: {
              name: installable.name,
              version,
              stable: version.replace(PRERELEASE_PART, ''),
            },
          }
        : {};
    } catch (error) {
      return {
        problem: {
          file: join(installable.path, 'package.json'),
          message: `cannot read the version of ${installable.name}: ${TextValue.messageOf({ error })}`,
        },
      };
    }
  }
}
