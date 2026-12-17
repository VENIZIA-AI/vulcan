import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Where a project keeps its own rules. Node only: the subagent hook reads it and loads no schema. */
export class RuleLayout {
  /** The layout before the rules tree: one file of tables. */
  static readonly FILE = '.agents/rules.md';

  /** The rules tree: `.agents/rules/<group>/<topic>/<ID>.md`, one file per rule. */
  static readonly FOLDER = '.agents/rules';

  /** The project still has the old file, whatever the folder holds: a project that has the tree and the file is half moved. */
  static hasOldFile(opts: { root: string }): boolean {
    return existsSync(join(opts.root, RuleLayout.FILE));
  }

  /** The project has the tree: its folder exists. */
  static hasTree(opts: { root: string }): boolean {
    return existsSync(join(opts.root, RuleLayout.FOLDER));
  }

  /** What an agent is told to open for the project's own rules: the folder of the tree, else the file. */
  static documentOf(opts: { root: string }): string {
    return RuleLayout.hasTree(opts) ? `${RuleLayout.FOLDER}/` : RuleLayout.FILE;
  }
}
