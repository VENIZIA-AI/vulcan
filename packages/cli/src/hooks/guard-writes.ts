import { CommandView } from './command-view.ts';
import type { ICommandView } from './command-view.ts';
import { HookConstants } from './common/index.ts';
import type { ISimpleCommand, IWriteCheck, IWriteHit } from './common/index.ts';
import { HookDecision } from './decision.ts';
import { FetchedRun } from './fetched-run.ts';
import { GitHookWrites } from './git-hook-writes.ts';
import type { IProjectCommandCheck } from './project-guards.ts';
import { ScriptRunners } from './script-runners.ts';
import { ScriptVariables } from './script-variables.ts';
import { ShellAliases } from './shell-aliases.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';
import { ShellStartup } from './shell-startup.ts';
import { ShellParser } from './shell.ts';
import { UnseenWords } from './unseen-words.ts';
import { WriteCommands } from './write-commands.ts';
import { WrittenRuns } from './written-runs.ts';

interface IInspectOptions {
  command: string;
  /** The project's own commands (`guard.writes.commands`), checked beside the fixed list. */
  extra?: IProjectCommandCheck[];
}

export class WriteGuard {
  /**
   * Every reason `command` looks like a write the base rules reserve for a human (V-W01-001, V-W01-002): a command of
   * the table (`WriteCommands`) or of the project's own list, in each simple command the shell parser finds, and
   * what a database client is given that the line does not show.
   */
  static inspectCommand(opts: IInspectOptions): IWriteHit[] {
    // The patterns run on what the command runs, not on its text: a heredoc written to a file, the pattern
    // of an `rg` and a commit message are data.
    const view = CommandView.viewOf({ command: opts.command, withMessages: true });
    const hits: IWriteHit[] = [
      ...WriteGuard.commandChecksOf({ view, extra: opts.extra }).map((check) => {
        return {
          rule: check.rule,
          message: check.what,
        };
      }),
      ...view.commands.flatMap((command) => {
        return WriteCommands.inspectClient({ command });
      }),
      ...view.parsed.flatMap((command) => {
        return WriteCommands.inspectFed({ command });
      }),
      ...ScriptVariables.hitsOf({ commands: view.parsed, text: opts.command }),
      ...FetchedRun.hitsOf({ commands: view.parsed }),
      ...ShellFeeds.hitsOf({ commands: view.parsed, parse: ShellParser.commandsOf }),
      ...GitHookWrites.hitsOf({ commands: view.parsed, text: opts.command }),
      ...ShellAliases.hitsOf({ commands: view.parsed, text: opts.command }),
      ...UnseenWords.hitsOf({ commands: view.parsed }),
      ...WrittenRuns.hitsOf({ commands: view.parsed, text: opts.command }),
      ...ShellStartup.hitsOf({ commands: view.parsed }),
    ];
    const keys = new Set<string>();

    return hits.filter((hit) => {
      const key = `${hit.rule}\n${hit.message}`;

      if (keys.has(key)) {
        return false;
      }

      keys.add(key);

      return true;
    });
  }

  /**
   * The table's checks that match what a command line runs, and the project's own patterns. A check of the
   * table does not apply to a call of its program that changes nothing (`--help`, `--dry-run`, `curl -G`); a
   * whole line that pipes into a runner (no command behind it) always counts.
   */
  private static commandChecksOf(opts: {
    view: ICommandView;
    extra: IProjectCommandCheck[] | undefined;
  }): IWriteCheck[] {
    const { texts, sources } = opts.view;
    const fixed = WriteCommands.CHECKS.filter((check) => {
      return texts.some((text, index) => {
        const command = sources[index];

        if (command === undefined) {
          return check.pattern.test(text);
        }

        if (check.isWordName && opts.view.unrun.has(command)) {
          return false;
        }

        const { program, args } = WriteGuard.callOf({ command });
        const { script } = ScriptRunners.callOf({ program, args });
        // `python manage.py migrate --plan`: the script is the program the row names.
        const named = script === undefined ? program : ShellPrograms.basenameOf({ word: script });

        return (
          WriteCommands.isLive({ check, program, args }) &&
          WriteCommands.isLive({ check, program: named, args }) &&
          check.pattern.test(text)
        );
      });
    });
    const project = (opts.extra ?? [])
      .map((check) => {
        return {
          rule: check.rule,
          what: `${check.what} (this project's pattern)`,
          pattern: check.pattern,
        };
      })
      .filter((check) => {
        return texts.some((text) => {
          return check.pattern.test(text);
        });
      });

    return [...fixed, ...project];
  }

  /** The program a simple command runs, past wrappers (`sudo`, `env`) and launchers (`npx` then a program, `uv run`). */
  private static callOf(opts: { command: ISimpleCommand }): { program: string; args: string[] } {
    const launched = ScriptRunners.launchedOf(ShellPrograms.programOf({ command: opts.command }));

    return { program: ShellPrograms.basenameOf({ word: launched.name }), args: launched.args };
  }

  /** The hits the reason lists; a line of many commands can find dozens. */
  private static readonly MAX_LISTED_HITS = 20;

  static buildDecision(opts: { hits: IWriteHit[]; asks?: string; asksNote?: string }) {
    const listed = opts.hits.slice(0, WriteGuard.MAX_LISTED_HITS);
    const unlisted = opts.hits.length - listed.length;

    return HookDecision.forHost({
      asks: opts.asks,
      asksNote: opts.asksNote,
      output: {
        hookSpecificOutput: {
          hookEventName: HookConstants.PRE_TOOL_USE,
          permissionDecision: HookConstants.GUARD_DECISION,
          permissionDecisionReason: [
            `This command looks like ${opts.hits.length === 1 ? 'an action' : 'actions'} the base rules reserve for a human:`,
            ...listed.map((hit) => {
              return `  - ${hit.rule}: ${hit.message}`;
            }),
            ...(unlisted > 0 ? [`  - and ${unlisted} more`] : []),
            '',
            'The rules reject "it is only dev", "it is only a test row" and "it is reversible".',
            'Produce the script, the SQL or the manifest and hand it over instead of running it.',
          ].join('\n'),
        },
      },
    });
  }
}
