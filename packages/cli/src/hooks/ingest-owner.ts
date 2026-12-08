import { ShellPrograms } from './shell-programs.ts';

/**
 * `vulcan board ingest token add|list|revoke` say who may send to an ingest server, so only the owner runs them. The same
 * words reach the board package's own program, by its name or by its entry file.
 */
export class IngestOwnerCommands {
  static readonly MESSAGE =
    'vulcan board ingest token add, list and revoke say who may send to an ingest server: the owner runs it (! vulcan board ingest token ...)';

  private static readonly ACTIONS: ReadonlySet<string> = new Set(['add', 'list', 'revoke']);

  /** The flags of `ingest` that take a value, which may stand between its words. */
  private static readonly VALUED: ReadonlySet<string> = new Set(['--config', '--projects']);

  private static readonly RUNNERS: ReadonlySet<string> = new Set(['bun', 'bunx', 'node', 'npx']);

  /** A word whose value the shell makes: a variable or a substitution. */
  private static readonly EXPANSION = /[$`]/;

  static isOwnerOnly(opts: {
    program: string;
    name: string;
    args: string[];
    isFed: boolean;
  }): boolean {
    const { args, isFed } = opts;
    const isDirect = IngestOwnerCommands.isProgram({ word: opts.program });
    const at = isDirect
      ? -1
      : args.slice(0, 3).findIndex((word) => IngestOwnerCommands.isProgram({ word }));

    if (!isDirect && (at === -1 || !IngestOwnerCommands.RUNNERS.has(opts.name))) {
      return false;
    }

    const words = IngestOwnerCommands.positionals({ args: args.slice(at + 1) });
    const isOpen = (word: string | undefined): boolean =>
      word === undefined ? isFed : IngestOwnerCommands.EXPANSION.test(word);
    // `vulcan` has `board` before `ingest`; the board's own program does not.
    const [group, type, action] = words[0] === 'board' ? words.slice(1) : words;

    if (group !== 'ingest' && !(isOpen(group) && type === 'token')) {
      return false;
    }

    if (type !== 'token' && !isOpen(type)) {
      return false;
    }

    return isOpen(action) || IngestOwnerCommands.ACTIONS.has(action ?? '');
  }

  /** `vulcan` or `vulcan-board` by name, path or package spec, or a `cli.js` or `cli.ts` that may be the entry of either. */
  private static isProgram(opts: { word: string }): boolean {
    const name = ShellPrograms.basenameOf(opts).replace(/@[^/]*$/, '');

    return name === 'vulcan' || name === 'vulcan-board' || name === 'cli.js' || name === 'cli.ts';
  }

  private static positionals(opts: { args: string[] }): string[] {
    return opts.args.filter(
      (word, index) =>
        !word.startsWith('-') && !IngestOwnerCommands.VALUED.has(opts.args[index - 1] ?? ''),
    );
  }
}
