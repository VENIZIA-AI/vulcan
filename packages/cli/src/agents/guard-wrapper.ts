/** The command lines that pass while the install is missing: they are how it is repaired (`bun install`, `vulcan project sync`). Same set as the Claude wrappers of `base/claude/settings.json`. */
const REPAIR_LINE =
  '(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules/[.]bin/vulcan project sync( --?[a-z][a-z-]*( [[:alnum:]_./@-]+)?)*)';

/** The pieces the hook wrappers of the agents that cannot ask share. */
export class GuardWrapper {
  /**
   * A shell test on the hook input in `$in`: succeeds only when the call is the shell tool (`<toolKey>` is `<tool>`) and its
   * `<field>` is one repair line and nothing else. Anything it cannot read fails the test, so the call is denied.
   */
  static repairTest(opts: { toolKey: string; tool: string; field: string }): string {
    return `printf '%s' "$in" | grep -Eq '"${opts.toolKey}" *: *"${opts.tool}"' && printf '%s' "$in" | grep -Eq '"${opts.field}" *: *"${REPAIR_LINE}"'`;
  }

  /** What a denied call is told while the install is missing; `entry` names the hook to remove by hand to stop the guards for good. */
  static unavailableText(opts: { entry: string }): string {
    return `The VULCAN guards cannot run: node_modules/@venizia/vulcan is missing or bun is not on PATH, so every call but a repair is denied. Run bun install, put bun on PATH, or run bun node_modules/.bin/vulcan project sync; to stop the guards for good, remove ${opts.entry} from the hooks file by hand.`;
  }
}
