/** The commands that pass while the install is missing or out of step: they are how it is repaired (`bun install`, `vulcan project sync`). */
const REPAIR =
  /^\s*(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules\/\.bin\/vulcan project sync( --?[a-z][a-z-]*( [\w./@-]+)?)*)\s*$/;

export class GuardRepair {
  /** Whether `command` is exactly a repair line and nothing else (no second command, no substitution). */
  static isRepair(opts: { command: string | undefined }): boolean {
    return opts.command !== undefined && REPAIR.test(opts.command);
  }
}
