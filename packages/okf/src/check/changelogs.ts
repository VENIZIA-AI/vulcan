import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RecordValue } from '../common/record.ts';
import { TextValue } from '../common/text.ts';
import { OkfProject } from '../project/index.ts';
import { OkfFrontmatter } from '../spec/frontmatter.ts';

const DATED_ENTRY = /^\d{4}-\d{2}-\d{2}-.*\.md$/;

const VERSION_FOLDER = /^\d+\.\d+\.\d+$/;

/** `'<npm name>@<version>'` - the name may be scoped, so the version is after the LAST `@`. */
const RELEASE_OVERRIDE = /^(.+)@([^@]+)$/;

type TRecord = Record<string, unknown>;

const frontmatterOf = (opts: { text: string }): TRecord => {
  const block = OkfFrontmatter.split(opts).yaml;
  const parsed = { value: block === undefined ? undefined : Bun.YAML.parse(block) };

  return RecordValue.isRecord(parsed) ? parsed.value : {};
};

/** The tag a release override names, by one template of the project; a `<date>` part matches any date. */
const tagPatternOf = (opts: { template: string; dir: string; version: string }): RegExp => {
  const escaped = TextValue.escapeLiteral({ text: opts.template });

  return new RegExp(
    `^${escaped
      .replace(/<dir>/g, opts.dir)
      .replace(/<version>/g, TextValue.escapeLiteral({ text: opts.version }))
      .replace(/<date>/g, '\\d{4}-\\d{2}-\\d{2}')}$`,
  );
};

/** `git tag`, read once, only when an override needs it. */
const tagsOf = (opts: { root: string }): string[] => {
  const result = spawnSync('git', ['tag', '--list'], { cwd: opts.root, encoding: 'utf8' });

  return result.status === 0
    ? (result.stdout ?? '').split('\n').filter((tag) => {
        return tag.length > 0;
      })
    : [];
};

export class ChangelogCheck {
  /**
   * Project Contract v1, C3: every dated changelog entry declares the packages it covers by npm name -
   * atlas reads that list and never the prose. An optional `release: '<npm name>@<version>'` places an
   * entry git would place wrong (a backfill); it must name a tag that exists.
   */
  static collectProblems(): string[] {
    const project = OkfProject.read();
    const directory = project.changelogs;

    if (directory === undefined || !existsSync(directory)) {
      return [];
    }

    const names = new Map(
      project.packages.map((entry) => {
        return [entry.name, entry.dir];
      }),
    );
    const problems: string[] = [];
    let tags: string[] | undefined;

    const entries = readdirSync(directory, { withFileTypes: true })
      .flatMap((dirent) => {
        if (dirent.isDirectory() && VERSION_FOLDER.test(dirent.name)) {
          return existsSync(join(directory, dirent.name, 'log.md'))
            ? [`${dirent.name}/log.md`]
            : [];
        }

        return DATED_ENTRY.test(dirent.name) ? [dirent.name] : [];
      })
      .sort();

    for (const file of entries) {
      const path = relative(project.root, join(directory, file));
      let frontmatter: TRecord;

      // One broken entry is one problem; the rest of the directory is still checked.
      try {
        frontmatter = frontmatterOf({ text: readFileSync(join(directory, file), 'utf8') });
      } catch (error) {
        problems.push(
          `changelog: ${path}: the frontmatter is not valid YAML (${TextValue.messageOf({ error })})`,
        );
        continue;
      }

      // `packages: []` is a decision - an entry about no package, such as repository tooling. Only a
      // missing list is undecided.
      if (!Array.isArray(frontmatter.packages)) {
        problems.push(
          `changelog: ${path} declares no packages - add \`packages: [<npm name>, ...]\` to its frontmatter (\`packages: []\` for an entry about no package)`,
        );
        continue;
      }

      const declared: unknown[] = frontmatter.packages;

      for (const name of declared) {
        if (typeof name !== 'string' || !names.has(name)) {
          problems.push(
            `changelog: ${path} names '${String(name)}', not a declared package's npm name`,
          );
        }
      }

      if (typeof frontmatter.release !== 'string') {
        continue;
      }

      const override = RELEASE_OVERRIDE.exec(frontmatter.release);
      const dir = override === null ? undefined : names.get(override[1]);

      if (override === null || dir === undefined) {
        problems.push(
          `changelog: ${path}: release '${frontmatter.release}' is not '<declared npm name>@<version>'`,
        );
        continue;
      }

      tags ??= tagsOf({ root: project.root });

      const patterns = [project.tagPattern, ...project.legacyTagPatterns].map((template) => {
        return tagPatternOf({ template, dir, version: override[2] });
      });

      if (
        !tags.some((tag) => {
          return patterns.some((pattern) => {
            return pattern.test(tag);
          });
        })
      ) {
        const expected = project.tagPattern
          .replace(/<dir>/g, dir)
          .replace(/<version>/g, override[2])
          .replace(/<date>/g, 'YYYY-MM-DD');

        problems.push(
          `changelog: ${path}: release '${frontmatter.release}' names no tag (${expected})`,
        );
      }
    }

    return problems;
  }
}
