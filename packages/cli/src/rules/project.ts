import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuleConstants } from './common/constants.ts';
import { RuleFiles } from './file.ts';
import { RuleParser } from './parser.ts';

const PROJECT_ID = new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}$`);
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
      const rule = RuleFiles.parse({
        file: join(opts.root, file),
        directory: join(opts.root, ProjectRules.FOLDER),
        idPattern: PROJECT_ID,
        isEnforcementRequired: false,
      });

      return `| ${rule.id} | ${rule.sentence} |${rule.enforcement === '' ? '' : ` ${rule.enforcement} |`}`;
    });
  }

  /** The rows joined, for the readers that look a reference up in text. */
  static textOf(opts: { root: string }): string {
    return ProjectRules.rowsOf(opts).join('\n');
  }
}
