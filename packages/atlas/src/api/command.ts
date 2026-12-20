import { ProjectConfig } from '#src/common/project-config';
import { SymbolCompute } from '#src/symbols/compute';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APIReference } from './generator.ts';
import { APIPackages } from './packages.ts';

/** `vulcan atlas api gen|check|undocumented`: runs the API reference and prints what it found. */
export class APICommand {
  private static readonly USAGE =
    'usage: vulcan atlas api gen|check | undocumented [--package <dir, name or path>]...';

  static async run(opts: { command?: string; args?: string[] }): Promise<number> {
    if (opts.command !== 'gen' && opts.command !== 'check' && opts.command !== 'undocumented') {
      console.error(APICommand.USAGE);

      return 2;
    }

    const project = ProjectConfig.readAtlasProject();
    const wiki = project.knowledge.wiki;

    if (wiki === undefined) {
      console.error(
        'vulcan atlas api: this project declares no wiki (knowledge.wiki in the config)',
      );

      return 1;
    }

    const { names: only, unmatched } = APIPackages.resolve({ args: opts.args ?? [], project });

    if (unmatched.length > 0) {
      console.error(
        unmatched.includes('')
          ? 'vulcan atlas api: --package needs a value (a package dir, npm name or path)'
          : `vulcan atlas api: --package ${unmatched
              .map((value) => {
                return `'${value}'`;
              })
              .join(', ')} matches no package of this project (use its dir, npm name or path)`,
      );

      return 2;
    }

    // Only `undocumented` reads a package that publishes its source: a page or a check of pages needs declaration text.
    const all = await SymbolCompute.symbolsOfRepository({
      project,
      withSource: opts.command === 'undocumented',
    });
    const records =
      only === undefined
        ? all
        : all.filter((record) => {
            return only.includes(record.package);
          });

    if (records.length === 0) {
      console.error('vulcan atlas api: no exports found - build the packages first');

      return 1;
    }

    if (opts.command === 'undocumented') {
      const gaps = APIReference.undocumentedOf({
        records,
        packages: project.packages.map((item) => {
          return { name: item.name, path: item.path };
        }),
      });

      if (gaps.length === 0) {
        console.log('every export has TSDoc');

        return 0;
      }

      for (const gap of gaps) {
        console.error(`${gap.specifier}: ${gap.names.join(', ')}`);
      }

      console.error(
        `${gaps.reduce((sum, gap) => {
          return sum + gap.names.length;
        }, 0)} exports have no TSDoc`,
      );

      return 1;
    }

    const packages = project.packages.map((item) => {
      return { name: item.name, path: item.path };
    });
    const expected = APIReference.filesOf({ records, packages });
    const directory = join(wiki, APIReference.DIRECTORY);

    if (opts.command === 'check') {
      const stale = APIReference.staleOf({ expected, directory });

      if (stale.length === 0) {
        console.log(`fresh ${APIReference.DIRECTORY} (${expected.size} files)`);

        return 0;
      }

      console.error(
        `stale ${APIReference.DIRECTORY}: ${stale.join(', ')} - the public API or its TSDoc changed; run \`vulcan atlas api gen\``,
      );

      return 1;
    }

    mkdirSync(directory, { recursive: true });

    const staleNames = APIReference.staleOf({ expected, directory });

    for (const name of staleNames) {
      if (!expected.has(name)) {
        rmSync(join(directory, name));
      }
    }

    for (const [file, text] of expected) {
      writeFileSync(join(directory, file), text);
    }

    console.log(`wrote ${expected.size} files to ${APIReference.DIRECTORY}`);

    return 0;
  }
}
