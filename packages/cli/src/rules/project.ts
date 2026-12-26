import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuleConstants } from './common/constants.ts';
import type { IRuleFile } from './common/index.ts';
import { RuleFiles } from './file.ts';
import { RuleLayout } from './layout.ts';
import { RuleParser } from './parser.ts';

const PROJECT_ID = new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}$`);

const RULE_FILE = new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}\\.md$`);

/** Where a project keeps its own rules, and how every reader gets their rows from either layout. */
export class ProjectRules {
  static readonly FILE = RuleLayout.FILE;

  static readonly FOLDER = RuleLayout.FOLDER;

  /** The rule files of the tree, from the project root, sorted; none when the project has no tree. */
  static treeFiles(opts: { root: string }): string[] {
    return ProjectRules.filesWhere({
      root: opts.root,
      test: (name) => {
        return RULE_FILE.test(name);
      },
    });
  }

  private static filesWhere(opts: { root: string; test: (name: string) => boolean }): string[] {
    const folder = join(opts.root, ProjectRules.FOLDER);

    if (!existsSync(folder)) {
      return [];
    }

    return readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => {
        return entry.isFile() && opts.test(entry.name);
      })
      .map((entry) => {
        return join(entry.parentPath, entry.name).slice(opts.root.length + 1);
      })
      .sort();
  }

  /** The `.md` files under the rules folder that sync and doctor do not read, because the name is no rule ID; a `README.md` is no rule. */
  static strayFiles(opts: { root: string }): string[] {
    return ProjectRules.filesWhere({
      root: opts.root,
      test: (name) => {
        return name.endsWith('.md') && name !== 'README.md' && !RULE_FILE.test(name);
      },
    });
  }

  /** Every rule of the tree, parsed, in the order of `treeFiles`. */
  static files(opts: { root: string }): IRuleFile[] {
    return ProjectRules.treeFiles(opts).map((file) => {
      return RuleFiles.parse({
        file: join(opts.root, file),
        directory: join(opts.root, ProjectRules.FOLDER),
        idPattern: PROJECT_ID,
        isEnforcementRequired: false,
      });
    });
  }

  /** The path a manifest records for the project's rules: the folder when the project has the tree, else the file. */
  static pathOf(opts: { root: string }): string {
    return ProjectRules.treeFiles(opts).length > 0 ? ProjectRules.FOLDER : ProjectRules.FILE;
  }

  /** The project's rules as table rows, `| ID | rule | enforcement |`, from the tree when there is one, else from the file. */
  static rowsOf(opts: { root: string }): string[] {
    const rules = ProjectRules.files(opts);

    if (rules.length === 0) {
      const file = join(opts.root, ProjectRules.FILE);

      return existsSync(file)
        ? RuleParser.extractRows({ markdown: readFileSync(file, 'utf8') })
        : [];
    }

    return rules.map((rule) => {
      return `| ${rule.id} | ${rule.sentence} |${rule.enforcement === '' ? '' : ` ${rule.enforcement} |`}`;
    });
  }

  /** The rows joined, for the readers that look a reference up in text. */
  static textOf(opts: { root: string }): string {
    return ProjectRules.rowsOf(opts).join('\n');
  }
}
