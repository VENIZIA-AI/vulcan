import { LoaderEnvironment } from '../hooks/loader-environment.ts';
import { HooksFolder } from './hooks-folder.ts';

/** The command lines that pass while the install is missing: they are how it is repaired (`bun install`, `vulcan project sync`). Same set as the Claude wrappers of `base/claude/settings.json`. */
const REPAIR_LINE =
  '(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules/[.]bin/vulcan project sync( --?[a-z][a-z-]*( [[:alnum:]_./@-]+)?)*)';

/** The pieces the hook wrappers of the agents that cannot ask share. */
export class GuardWrapper {
  /**
   * A shell test on the hook input in `$in`: succeeds only when the call is the shell tool (`<toolKey>` is `<tool>`) and its
   * `<field>` is one repair line and nothing else. Anything it cannot read fails the test, so the call is denied.
   */
  static repairTest(opts: {
    toolKey: string;
    tool: string;
    field: string;
    hooksFolder?: string | undefined;
  }): string {
    const line =
      opts.hooksFolder === undefined
        ? REPAIR_LINE
        : REPAIR_LINE.replace(
            'bun (install|i)',
            `bun (install|i)( --cwd ${opts.hooksFolder.replace(/[.]/g, '[.]')})?`,
          );

    return `printf '%s' "$in" | grep -Eq '"${opts.toolKey}" *: *"${opts.tool}"' && printf '%s' "$in" | grep -Eq '"${opts.field}" *: *"${line}"'`;
  }

  /**
   * What a denied call is told while the install is missing; `entry` names the hook to remove by hand to stop the guards for
   * good. With `hooksFolder` the install that is missing is that folder's, so the repair names it (`bun install --cwd <folder>`,
   * which the wrapper lets through too).
   */
  static unavailableText(opts: { entry: string; hooksFolder?: string | undefined }): string {
    const install =
      opts.hooksFolder === undefined ? 'bun install' : `bun install --cwd ${opts.hooksFolder}`;

    return `The VULCAN guards cannot run: node_modules/@venizia/vulcan is missing or bun is not on PATH, so every call but a repair is denied. Run ${install}, put bun on PATH, or run bun node_modules/.bin/vulcan project sync; to stop the guards for good, remove ${opts.entry} from the hooks file by hand.`;
  }

  /**
   * The command of the one Claude Code PreToolUse guard entry. It runs `guard.ts claude` of the installed package with the event on stdin and a
   * deadline of 30 s, and prints what the process printed. Anything but one JSON answer (an exit that is not 0, a kill, no output, output that is not a
   * `hookSpecificOutput` line or the allow sentinel) is the process not being able to answer: every call is denied, bar a repair line, whatever the tool. The
   * same happens when bun, the package or `guard.ts` is missing. No `timeout(1)` is used (it is not on every system): bun runs in the background and a
   * watcher kills it, and the watcher and its `sleep` are ended when bun ends first.
   */
  static command(opts: { hooksFolder?: string | undefined } = {}): string {
    const repair = GuardWrapper.repairTest({
      toolKey: 'tool_name',
      tool: 'Bash',
      field: 'command',
      hooksFolder: opts.hooksFolder,
    });
    const install =
      opts.hooksFolder === undefined ? 'bun install' : `bun install --cwd ${opts.hooksFolder}`;
    const shell = [
      LoaderEnvironment.shellUnset(),
      'f="${CLAUDE_PROJECT_DIR:-$PWD}/node_modules/@venizia/vulcan/base/hooks/guard.ts";',
      'in=$(cat);',
      `ok() { ${repair}; };`,
      'stop() { echo "vulcan: VULCAN guards unavailable: $1" >&2; ok && exit 0; exit 2; };',
      'if [ -f "$f" ] && command -v bun >/dev/null 2>&1; then',
      'out=$( { printf \'%s\' "$in" | bun --no-env-file --config=/dev/null "$f" "claude" & b=$!;',
      "( sleep 30 & p=$!; trap 'kill $p; exit' TERM; wait $p; kill -9 $b ) >/dev/null 2>&1 & w=$!;",
      'wait $b; s=$?; kill $w >/dev/null 2>&1; printf \'\\n%s\' "$s"; } );',
      "s=$(printf '%s' \"$out\" | tail -n 1); out=$(printf '%s' \"$out\" | sed '$d');",
      'if [ "$s" = 0 ]; then',
      'case "$out" in',
      `'{"decision":"allow"}') exit 0;;`,
      `'{"hookSpecificOutput":'*) if [ "$(printf '%s' "$out" | wc -l)" = 0 ]; then printf '%s\\n' "$out"; exit 0; fi;;`,
      'esac; fi;',
      'stop "the guard process (guard.ts) crashed, timed out or printed something that is not an answer (exit $s)";',
      'fi;',
      'if [ ! -f "$f" ] && [ -f "${f%/*/*/*}/package.json" ]; then',
      'stop "guard.ts is not in this installed node_modules/@venizia/vulcan (an older release): pin a release that has it, then run bun node_modules/.bin/vulcan project sync - the commands that pass until then";',
      'fi;',
      'command -v bun >/dev/null 2>&1 || stop "bun is not on PATH - put bun on PATH (Claude Code may have started without your shell\'s PATH)";',
      `stop "node_modules/@venizia/vulcan is missing - run ${install} (the one command that passes until then)"`,
    ].join(' ');

    return HooksFolder.rewrite({ text: shell, hooksFolder: opts.hooksFolder });
  }

  /** `settings` with the command of its guard entry (the one that runs `guard.ts`) built for `hooksFolder`: its repair line names the folder too. */
  static swapCommand(opts: {
    settings: Record<string, unknown>;
    hooksFolder: string | undefined;
  }): Record<string, unknown> {
    if (opts.hooksFolder === undefined) {
      return opts.settings;
    }

    const stock = GuardWrapper.command({});

    return JSON.parse(
      JSON.stringify(opts.settings).replace(
        JSON.stringify(HooksFolder.rewrite({ text: stock, hooksFolder: opts.hooksFolder })),
        () => JSON.stringify(GuardWrapper.command({ hooksFolder: opts.hooksFolder })),
      ),
    );
  }
}
