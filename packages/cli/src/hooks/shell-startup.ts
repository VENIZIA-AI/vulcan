import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The commands whose words set variables. */
const SETTERS = new Set(['declare', 'env', 'export', 'typeset']);

/** The variables that name a file every non-interactive bash, or every zsh, reads first. */
const ALWAYS_READ = /^(?:BASH_ENV|ZDOTDIR)=(?!(?:\/dev\/null)?$)/;

/** The variables a shell may find a startup file through. */
const READ_BY_A_SHELL = /^(?:ENV|HOME)=(?!(?:\/dev\/null)?$)/;

/** The options that name a startup file for a shell. */
const NAMES_STARTUP_FILE = /^--(?:init-file|rcfile)(?:=|$)/;

/** An entry of the shell's table of aliases, set as a variable. */
const ALIAS_TABLE = /^(?:BASH_ALIASES(?:\[|\+?=)|[gs]?aliases\[[^\]]*\]\+?=)/;

/**
 * What makes a shell load commands the line does not show: a startup file named by a variable or an option, or an alias
 * put straight into the shell's table. The guards read none of it. A login or interactive shell with neither reads the
 * person's own files, and does not ask.
 */
export class ShellStartup {
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const settings = opts.commands.flatMap((command) => {
      return ShellStartup.settingsOf({ command });
    });
    const shells = opts.commands.filter((command) => {
      return ShellStartup.isShell({ command });
    });
    const setting =
      settings.find((word) => {
        return (
          ALWAYS_READ.test(word) ||
          ALIAS_TABLE.test(word) ||
          (shells.length > 0 && READ_BY_A_SHELL.test(word))
        );
      }) ??
      shells
        .flatMap((command) => {
          return ShellPrograms.programOf({ command }).args;
        })
        .find((word) => {
          return NAMES_STARTUP_FILE.test(word);
        });

    if (setting === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
        message: `\`${setting.slice(0, 60)}\` makes a shell load commands or aliases the guards do not read. Write the command out`,
      },
    ];
  }

  /** The words of a command that set a variable: before its program, or the arguments of `export` and its like. */
  private static settingsOf(opts: { command: ISimpleCommand }): string[] {
    const { words, assignments } = opts.command;
    const { index } = ShellPrograms.programOf(opts);
    const before = index === -1 ? words : words.slice(0, index);

    // The parser takes `name[key]=value` for the program.
    const first = words.slice(0, 1);

    return [...assignments, ...first, ...(SETTERS.has(first[0] ?? '') ? words : before)];
  }

  private static isShell(opts: { command: ISimpleCommand }): boolean {
    const { name } = ShellPrograms.programOf(opts);

    return ShellPrograms.SHELL_SET.has(ShellPrograms.basenameOf({ word: name }));
  }
}
