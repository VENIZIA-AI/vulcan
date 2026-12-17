import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { VulcanError } from '../common/error.ts';
import { RecordValue } from '../common/record.ts';
import { OkfProject } from '../project/index.ts';
import type { TBindingClass, TMakeTarget, TSourceMapEntry } from './common/types.ts';
import { SourceScanner } from './scanner.ts';
import { TextValue } from '../common/text.ts';

/** A path under the project root. */
const projectPath = (opts: { path: string }): string => {
  return join(OkfProject.read().root, opts.path);
};

/** First sentence only - manifest descriptions run to paragraph length and would wreck the table. */
const firstSentence = (opts: { text: string }): string => {
  const match = opts.text.match(/^(.*?[.!?])(\s|$)/);

  return (match ? match[1] : opts.text).trim();
};

export class SourceCollector {
  /** Const-classes of binding keys in one file: `static readonly X = '...'` grouped by declaring class. */
  static collectBindingKeys(opts: { file: string }): TBindingClass[] {
    if (!existsSync(opts.file)) {
      return [];
    }

    const src = readFileSync(opts.file, 'utf8');
    const out: TBindingClass[] = [];

    const classes = src.matchAll(/export\s+class\s+(\w+)[^{]*\{([\s\S]*?)\n\}/g);

    for (const cls of classes) {
      // Line-anchored and single-line on purpose: `^\s*static` skips a `private static` member, and a
      // value class that cannot span lines stops a non-string member from swallowing the next constant.
      const keys = [
        ...cls[2].matchAll(/^\s*static\s+readonly\s+(\w+)\s*[:=][^'"`\n]*['"`]([^'"`\n]+)['"`]/gm),
      ].map((match) => {
        return { key: match[1], value: match[2] };
      });

      if (keys.length) {
        out.push({ name: cls[1], keys });
      }
    }

    return out.sort((a, b) => {
      return a.name.localeCompare(b.name);
    });
  }

  /**
   * Every root make target, read from make's own database (`make -pRrq`), so the targets generated
   * from `PACKAGES` are listed too. The description comes from the target's `make help` row
   * (make/help.mk): an exact name, a name in an `a / b` row, or a `<pkg>` row matching one package.
   * Without one, from a `target: ## description` line in any makefile make read - how a shipped module
   * such as vulcan.mk describes its targets.
   */
  static collectMakefileTargets(): TMakeTarget[] {
    if (!existsSync(projectPath({ path: 'Makefile' }))) {
      return [];
    }

    let made: ReturnType<typeof Bun.spawnSync>;

    try {
      made = Bun.spawnSync(['make', '--no-print-directory', '-pRrq', ':'], {
        cwd: OkfProject.read().root,
        env: { ...process.env },
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (error) {
      throw VulcanError.of({
        message: `okf: make is not on PATH - the Makefile targets page needs it (${TextValue.messageOf({ error })})`,
        cause: error,
      });
    }

    // Asking for the target `:` prints the database and always ends in "No rule to make target ':'";
    // any other `***` error (warnings are not errors) is make failing to read the Makefile, and a page written from what it printed
    // before failing would be truncated.
    const reason = (made.stderr ?? '')
      .toString()
      .split('\n')
      .find((line) => {
        return line.includes('*** ') && !line.includes("No rule to make target ':'");
      });

    if (reason !== undefined) {
      throw VulcanError.of({ message: `okf: make failed: ${reason}` });
    }

    const db = (made.stdout ?? '').toString();
    const lines = db.split('\n');

    const packagesLine =
      lines.find((line) => {
        return line.startsWith('PACKAGES := ');
      }) ?? '';
    const packages = packagesLine.slice('PACKAGES := '.length).split(' ').filter(Boolean);
    const pkgPattern = `(${[...packages, 'core'].join('|')})`;

    const help: { pattern: RegExp; description: string }[] = [];
    const helpFile = projectPath({ path: 'make/help.mk' });
    const helpText = existsSync(helpFile) ? readFileSync(helpFile, 'utf8') : '';

    const helpRows = helpText.matchAll(/HELP_ROW\) "((?:[^"\\]|\\.)+)" "((?:[^"\\]|\\.)*)"/g);

    for (const row of helpRows) {
      const description = row[2].replace(/\\"/g, '"');
      const names = row[1].split(' / ');

      for (const name of names) {
        const bare = name.replace(/ ARGS=.*$/, '').trim();
        const escaped = TextValue.escapeLiteral({ text: bare }).replace('<pkg>', pkgPattern);

        help.push({ pattern: new RegExp(`^${escaped}$`), description });
      }
    }

    const commented = new Map<string, string>();
    const makefiles = (
      lines.find((line) => {
        return line.startsWith('MAKEFILE_LIST := ');
      }) ?? ''
    )
      .slice('MAKEFILE_LIST := '.length)
      .split(' ')
      .filter(Boolean);

    for (const makefile of makefiles) {
      // make lists an include by the path it was given: relative to the root, or absolute.
      const file = isAbsolute(makefile) ? makefile : projectPath({ path: makefile });
      const makefileText = existsSync(file) ? readFileSync(file, 'utf8') : '';

      // A `;` starts an inline recipe: a `##` after it is the recipe's, never the description.
      const commentedRows = makefileText.matchAll(/^([a-z][\w-]*):[^#=;\n]*##\s*(.+)$/gm);

      for (const row of commentedRows) {
        commented.set(row[1], row[2].trim());
      }
    }

    const out: TMakeTarget[] = [];

    for (let index = 0; index < lines.length; index++) {
      if (lines[index] === '# Not a target:') {
        index++;
        continue;
      }

      const match = lines[index].match(/^([a-z][\w-]*):(?![:=])\s*(.*)$/);

      if (!match) {
        continue;
      }

      const description =
        help.find((entry) => {
          return entry.pattern.test(match[1]);
        })?.description ??
        commented.get(match[1]) ??
        '';

      out.push({ name: match[1], deps: match[2].trim(), description });
    }

    return out.sort((a, b) => {
      return a.name.localeCompare(b.name);
    });
  }

  static collectMap(): TSourceMapEntry[] {
    const out: TSourceMapEntry[] = [];

    const packages = SourceScanner.listPackages();

    for (const { dir: pkg, path } of packages) {
      const src = join(path, 'src');

      if (!existsSync(src)) {
        continue;
      }

      const subsystems = SourceScanner.listDirs({ dir: src })
        .filter((name) => {
          return name !== '__tests__';
        })
        .map((name) => {
          return {
            name,
            files: SourceScanner.sourceFiles({ dir: join(src, name) }).length,
          };
        })
        .filter((entry) => {
          return entry.files > 0;
        })
        .sort((a, b) => {
          return b.files - a.files || a.name.localeCompare(b.name);
        });

      out.push({
        pkg,
        // Relative to src/: a project that itself sits under a __tests__ directory still counts its files.
        total: SourceScanner.sourceFiles({ dir: src }).filter((file) => {
          return !`/${relative(src, file)}`.includes('/__tests__/');
        }).length,
        subsystems,
      });
    }

    return out;
  }

  /**
   * The spelling an all-caps brand forbids: its title case (`ACME` forbids `Acme`). A brand that is
   * not all caps forbids nothing. One rule, read by the prose cleanup and the docs style check.
   */
  static brandSpelling(opts: { brand: string }): RegExp | undefined {
    if (!/^[A-Z]{2,}$/.test(opts.brand)) {
      return undefined;
    }

    const titled = opts.brand[0] + opts.brand.slice(1).toLowerCase();

    return new RegExp(`\\b${titled}\\b`, 'g');
  }

  /**
   * Bring prose lifted from outside the bundle in line with the repo docs style.
   *
   * package.json descriptions are npm-facing marketing copy: they carry em-dashes and may spell an
   * all-caps brand in title case ("Acme"). The bundle is documentation, so it follows the docs rules
   * (hyphen, the brand as written) no matter where the text came from - and we do not rewrite
   * package.json, which is published to npm.
   */
  static sanitizeProse(opts: { text: string; brand: string }): string {
    const brandRule = SourceCollector.brandSpelling({ brand: opts.brand });
    const dashed = opts.text.replace(/\s*[—–]\s*/g, ' - ');

    return (brandRule ? dashed.replace(brandRule, opts.brand) : dashed).replace(/\s+/g, ' ').trim();
  }

  static collectPackageManifests(): { dir: string; name: string; description: string }[] {
    const out: { dir: string; name: string; description: string }[] = [];

    const packages = SourceScanner.listPackages();

    for (const { dir, path } of packages) {
      const manifest = join(path, 'package.json');

      if (!existsSync(manifest)) {
        continue;
      }

      const parsed = { value: JSON.parse(readFileSync(manifest, 'utf8')) };
      const fields = RecordValue.isRecord(parsed) ? parsed.value : {};

      // Deliberately no `version` - it churns the bundle on every release.
      out.push({
        dir,
        name: typeof fields.name === 'string' ? fields.name : dir,
        description: firstSentence({
          text: SourceCollector.sanitizeProse({
            text: typeof fields.description === 'string' ? fields.description : '',
            brand: OkfProject.read().brand,
          }),
        }),
      });
    }

    return out;
  }
}
