import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellPrograms } from './shell-programs.ts';
import { WriteCommandRows } from './write-command-rows.ts';

/** The programs a guard has a rule for, beside the rows of the write table and the shells. */
const GUARDED = [
  'bun',
  'bunx',
  'cp',
  'dd',
  'eval',
  'git',
  'mariadb',
  'mongo',
  'mongosh',
  'mv',
  'mysql',
  'node',
  'npx',
  'psql',
  'rm',
  'source',
  'sqlite3',
  'tee',
  'vulcan',
];

/**
 * An alias that can hide a command. The guards read the words of a line as they stand, so what an alias stands for is
 * never checked where it is used: defining one for a program they check asks, and so does turning aliases on in a script
 * of several lines, where an alias from a sourced file takes effect.
 */
export class ShellAliases {
  /** One hit for a line that defines such an alias or turns aliases on, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const isHidden = opts.commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      if (name === 'alias') {
        return args.some((word) => ShellAliases.isGuarded({ definition: word }));
      }

      return (
        name === 'shopt' &&
        opts.text.trim().includes('\n') &&
        args.includes('expand_aliases') &&
        args.some((word) => /^-[a-z]*s/.test(word))
      );
    });

    if (!isHidden) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message:
          'the line uses a shell alias for a command the guards check, or turns aliases on: they read the alias, not what it runs. Write the command out',
      },
    ];
  }

  /** Whether `name=value` names a guarded program, or a program the shell makes at run time. */
  private static isGuarded(opts: { definition: string }): boolean {
    const value = /^[^=-][^=]*=([\s\S]*)$/.exec(opts.definition)?.[1];

    if (value === undefined) {
      return false;
    }

    const words = value.split(/[\s;|&()'"]+/).filter((word) => word !== '');

    return (
      OwnerWords.isMade({ word: words[0] }) ||
      words.some((word) => ShellAliases.programs().has(ShellPrograms.basenameOf({ word })))
    );
  }

  private static programs(): ReadonlySet<string> {
    ShellAliases.known ??= new Set([
      ...GUARDED,
      ...ShellPrograms.SHELL_SET,
      ...WriteCommandRows.ROWS.flatMap((row) =>
        row.programs.map((word) => ShellPrograms.basenameOf({ word })),
      ),
    ]);

    return ShellAliases.known;
  }

  private static known: ReadonlySet<string> | undefined;
}
