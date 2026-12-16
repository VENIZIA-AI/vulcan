import { OkfFrontmatter } from '@venizia/vulcan-okf';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuleConstants } from './common/constants.ts';
import { RuleParser } from './parser.ts';

const RULE_FILE = new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}\\.md$`);

/** Where a project keeps its own rules, and how every reader gets their rows from either layout. */
export class ProjectRules {
  /** The layout before the rules tree: one file of tables. */
  static readonly FILE = '.agents/rules.md';

  /** The rules tree: `.agents/rules/<group>/<topic>/<ID>.md`, one file per rule. */
  static readonly FOLDER = '.agents/rules';

  /** The rule files of the tree, from the project root, sorted; none when the project has no tree. */
  static treeFiles(opts: { root: string }): string[] {
    const folder = join(opts.root, ProjectRules.FOLDER);

    if (!existsSync(folder)) {
      return [];
    }

    return readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && RULE_FILE.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name).slice(opts.root.length + 1))
      .sort();
  }

  /** The path a manifest records for the project's rules: the folder when the project has the tree, else the file. */
  static pathOf(opts: { root: string }): string {
    return ProjectRules.treeFiles(opts).length > 0 ? ProjectRules.FOLDER : ProjectRules.FILE;
  }

  /** The project's rules as table rows, `| ID | rule | enforcement |`, from the tree when there is one, else from the file. */
  static rowsOf(opts: { root: string }): string[] {
    const files = ProjectRules.treeFiles(opts);

    if (files.length === 0) {
      const file = join(opts.root, ProjectRules.FILE);

      return existsSync(file)
        ? RuleParser.extractRows({ markdown: readFileSync(file, 'utf8') })
        : [];
    }

    return files.map((file) => {
      const { yaml, body } = OkfFrontmatter.split({
        text: readFileSync(join(opts.root, file), 'utf8'),
      });
      const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });
      const data = parsed.ok ? parsed.data : {};
      const id = String(data['id'] ?? '');
      const enforcement = typeof data['enforcement'] === 'string' ? data['enforcement'] : '';
      const sentence = (
        body
          .replace(/^\s*# .*\n/, '')
          .trim()
          .split(/\n\s*\n/)[0] ?? ''
      ).replace(/\s+/g, ' ');

      return `| ${id} | ${sentence} |${enforcement === '' ? '' : ` ${enforcement} |`}`;
    });
  }

  /** The rows joined, for the readers that look a reference up in text. */
  static textOf(opts: { root: string }): string {
    return ProjectRules.rowsOf(opts).join('\n');
  }
}
