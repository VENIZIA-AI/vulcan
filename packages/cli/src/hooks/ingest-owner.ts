import { ShellPrograms } from './shell-programs.ts';

/**
 * `vulcan board ingest token add|list|revoke` say who may send to an ingest server, and `ingest key` makes the key its udp
 * clients trust, so only the owner runs them. The same words reach the board package's own program, by its name or by its
 * entry file.
 */
export class IngestOwnerCommands {
  static readonly MESSAGE =
    'vulcan board ingest token and key say who may send to an ingest server and what its clients trust: the owner runs them (! vulcan board ingest token ..., ! vulcan board ingest key new)';

  private static readonly ACTIONS: ReadonlySet<string> = new Set(['add', 'list', 'revoke']);

  /** The flags of `ingest` that take a value, so their value is not read as one of its words. */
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
    // A runner takes any number of its own flags before the program, so every argument is looked at.
    const at = isDirect ? -1 : args.findIndex((word) => IngestOwnerCommands.isProgram({ word }));

    if (!isDirect && (at === -1 || !IngestOwnerCommands.RUNNERS.has(opts.name))) {
      return false;
    }

    // The words are looked for in their order, not at their places: a flag with a value may stand between any two.
    const words = IngestOwnerCommands.positionals({ args: args.slice(at + 1) });
    const group = IngestOwnerCommands.after({ words, word: 'ingest' });

    if (group === undefined) {
      return isFed && words.at(-1) === 'board';
    }

    const token = IngestOwnerCommands.after({ words: group, word: 'token' });
    const key = IngestOwnerCommands.after({ words: group, word: 'key' });

    if (token === undefined && key === undefined) {
      return isFed && group.length === 0;
    }

    const isToken = token?.some(
      (word) => IngestOwnerCommands.ACTIONS.has(word) || IngestOwnerCommands.EXPANSION.test(word),
    );

    // Whatever follows `key` is the owner's.
    return isToken === true || (key?.length ?? 0) > 0 || (isFed && (token ?? key)?.length === 0);
  }

  /** The words after `word`, or after the first one the shell makes, which may be it; `undefined` when neither is there. */
  private static after(opts: { words: string[]; word: string }): string[] | undefined {
    const { words, word } = opts;
    const named = words.indexOf(word);
    const at =
      named === -1 ? words.findIndex((one) => IngestOwnerCommands.EXPANSION.test(one)) : named;

    return at === -1 ? undefined : words.slice(at + 1);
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
