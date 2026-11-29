/**
 * The stable step of a release writes the date into the version folder it releases: `released: YYYY-MM-DD` in the
 * frontmatter of `changelogs/<version>/log.md`, in the promotion commit. A folder with that line is frozen.
 *
 *   bun scripts/release/stamp-release.ts --version <X.Y.Z> --date <YYYY-MM-DD>
 *
 * It prints the path it wrote, so the workflow can `git add` it, and nothing when the project keeps no folder for
 * that version (a project of dated entries). A folder that already carries another date is refused.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OkfFrontmatter } from '../../packages/okf/src/spec/frontmatter.ts';
import { GithubRelease } from './github-release.ts';
import { MergeBackConstants, ReleaseMergeBack } from './merge-back.ts';

export class ReleaseStampConstants {
  static readonly VERSION = /^\d+\.\d+\.\d+$/;
  static readonly DATE = /^\d{4}-\d{2}-\d{2}$/;
  static readonly USAGE = 'stamp-release: --version <X.Y.Z> --date <YYYY-MM-DD>';
  static readonly NO_BLOCK =
    'no frontmatter block to write released: into: start the file with a line ---, then the fields, then a closing line ---';
  static readonly WRONG_BLOCK = 'the release cannot write released: into this frontmatter';
  static readonly BLOCK_FIX =
    'both lines must be exactly ---, each followed by a line break, with at least one line between them';
}

export class ReleaseStamp {
  /**
   * `text` with `released: <date>` as the last line of its frontmatter. `undefined` when it already says that date
   * (nothing to write); an error when it says another, has no frontmatter to put the line in, or the release and
   * the other readers would not end the block at the same line.
   */
  static stamped(opts: { text: string; date: string; file?: string }): string | undefined {
    const file = opts.file ?? MergeBackConstants.LOG_FILE;
    const matched = MergeBackConstants.FRONT_MATTER.exec(opts.text);
    const { yaml, body } = OkfFrontmatter.split(opts);

    if (yaml === undefined) {
      throw new Error(`${file}: ${ReleaseStampConstants.NO_BLOCK}`);
    }

    const block = opts.text.slice(0, opts.text.length - body.length);

    if (matched === null || matched[0].length !== block.length) {
      const causes = ReleaseStamp.faultsOf({ block }).join(', ');

      throw new Error(
        `${file}: ${ReleaseStampConstants.WRONG_BLOCK} (${causes}): ${ReleaseStampConstants.BLOCK_FIX}`,
      );
    }

    const existing = ReleaseMergeBack.releasedOf({ text: opts.text });

    if (existing !== undefined) {
      if (existing === opts.date) {
        return undefined;
      }

      throw new Error(`log.md already says released: ${existing}; a released folder is frozen`);
    }

    return ReleaseMergeBack.withReleased({ text: opts.text, date: opts.date });
  }

  /** Why the release cannot read a frontmatter block the other readers read: `block` is its text, fences included. */
  static faultsOf(opts: { block: string }): string[] {
    const lines = opts.block.split(/\r?\n/);
    const isEnded = lines[lines.length - 1] === '';
    const inner = isEnded ? lines.slice(0, -1) : lines;

    return [
      inner[0] === '---' ? [] : ['the first line has spaces or tabs after ---'],
      inner[inner.length - 1] === '---' ? [] : ['the closing line has spaces or tabs after ---'],
      isEnded ? [] : ['no line break follows the closing line'],
      inner.length > 2 ? [] : ['nothing is between the two lines'],
    ].flat();
  }

  /**
   * Writes the stamp into the version folder of `version` under `cwd` and returns the file it wrote, or `undefined`
   * when the project keeps no folder for that version. The merge-back trial calls it on its copy of main.
   */
  static stampFolder(opts: { cwd: string; version: string; date: string }): string | undefined {
    const file = ReleaseStamp.logOf({ cwd: opts.cwd, version: opts.version });

    if (file === undefined) {
      return undefined;
    }

    const next = ReleaseStamp.stamped({
      text: readFileSync(file, 'utf8'),
      date: opts.date,
      file,
    });

    if (next !== undefined) {
      writeFileSync(file, next);
    }

    return file;
  }

  /** The log.md of the version's folder, from the manifest's changelog folder; `undefined` when the project has none. */
  static logOf(opts: { cwd: string; version: string }): string | undefined {
    const { changelogs } = GithubRelease.manifestOf({ cwd: opts.cwd });
    const file = join(opts.cwd, changelogs, opts.version, MergeBackConstants.LOG_FILE);

    return existsSync(file) ? file : undefined;
  }

  static main(opts: { args: string[]; cwd?: string }): number {
    const version = ReleaseMergeBack.flagValue({ args: opts.args, flag: '--version' });
    const date = ReleaseMergeBack.flagValue({ args: opts.args, flag: '--date' });
    const cwd = opts.cwd ?? process.cwd();

    if (
      version === undefined ||
      date === undefined ||
      !ReleaseStampConstants.VERSION.test(version) ||
      !ReleaseStampConstants.DATE.test(date)
    ) {
      console.error(ReleaseStampConstants.USAGE);

      return 2;
    }

    try {
      const file = ReleaseStamp.stampFolder({ cwd, version, date });

      if (file !== undefined) {
        console.log(file);
      }

      return 0;
    } catch (error) {
      console.error(
        `ERROR | stamp-release: ${error instanceof Error ? error.message : String(error)}`,
      );

      return 1;
    }
  }
}

if (import.meta.main) {
  process.exit(ReleaseStamp.main({ args: process.argv.slice(2) }));
}
