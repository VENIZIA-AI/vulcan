import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { OwnerWords } from './owner-words.ts';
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

  /** What may come right after a word the shell makes that holds `ingest`, `token` or `key` and what leads to it. */
  private static readonly CONTINUES: ReadonlySet<string> = new Set([
    'token',
    'key',
    'new',
    ...IngestOwnerCommands.ACTIONS,
  ]);

  private static readonly PACKAGES: ReadonlySet<string> = new Set([
    '@venizia/vulcan',
    '@venizia/vulcan-board',
  ]);

  /** A program that is surely vulcan or the board: any project may have a `cli.js` of its own. */
  private static readonly OURS = /vulcan|(^|\/)board\//;

  static isOwnerOnly(opts: {
    program: string;
    name: string;
    args: string[];
    isFed: boolean;
    /** The folder the command runs in. */
    base: string;
  }): boolean {
    const { args, isFed } = opts;
    const isDirect = IngestOwnerCommands.isProgram({ word: opts.program });
    // A runner takes any number of its own flags before the program, so every argument is looked at.
    const named = isDirect
      ? -1
      : args.findIndex((word) => {
          return IngestOwnerCommands.isProgram({ word });
        });
    // The script a runner is given may be the board's when the shell makes its name.
    const made =
      named === -1 && !isDirect ? OwnerWords.madeScriptAt({ name: opts.name, args }) : -1;
    const at = named === -1 ? made : named;

    if (!isDirect && (at === -1 || !IngestOwnerCommands.RUNNERS.has(opts.name))) {
      return false;
    }

    const rest = args.slice(at + 1);
    const script = isDirect ? opts.program : (args[at] ?? '');
    const isOurs =
      IngestOwnerCommands.OURS.test(script) ||
      IngestOwnerCommands.isInOurPackage({ file: resolve(opts.base, script) });
    // The words that are no value of any flag, so they stand where a word of the command stands.
    const bare = rest.filter((word, index) => {
      return !word.startsWith('-') && !IngestOwnerCommands.isFlag(rest[index - 1] ?? '');
    });

    if (IngestOwnerCommands.isHidden({ words: bare, isOurs })) {
      return true;
    }

    // The words are looked for in their order, not at their places: a flag with a value may stand between any two.
    const words = IngestOwnerCommands.positionals({ args: rest });
    const group = IngestOwnerCommands.after({ words, word: 'ingest' });

    if (group === undefined) {
      // Fed words stand after the last one: where `board` or `ingest` would.
      return isFed && (bare.at(-1) === 'board' || (isOurs && bare.length === 0));
    }

    const token = IngestOwnerCommands.after({ words: group, word: 'token' });
    const key = IngestOwnerCommands.after({ words: group, word: 'key' });

    if (token === undefined && key === undefined) {
      // Fed words stand after the last one, so after `ingest` unless it already has its word.
      return isFed && words.includes('ingest') && !group.includes('serve');
    }

    const isToken = token?.some((word) => {
      return IngestOwnerCommands.ACTIONS.has(word) || OwnerWords.isMade({ word });
    });

    // Whatever follows `key` is the owner's.
    return (
      isToken === true ||
      (key?.length ?? 0) > 0 ||
      (isFed && (token?.length === 0 || key?.length === 0))
    );
  }

  /**
   * Whether a word the shell makes stands where `ingest`, `token` or `key` would, with nothing after it that says it is
   * something else: unquoted, it may split into all the words of an owner's command.
   */
  private static isHidden(opts: { words: string[]; isOurs: boolean }): boolean {
    const { words, isOurs } = opts;

    return words.some((word, index) => {
      const before = words[index - 1];
      const after = words[index + 1];

      return (
        OwnerWords.isMade({ word }) &&
        // Right after the program, only its name says whose words these are; `board` or `ingest` say it themselves.
        (before === undefined ? isOurs : before === 'board' || before === 'ingest') &&
        (after === undefined || IngestOwnerCommands.CONTINUES.has(after))
      );
    });
  }

  /** Whether the nearest `package.json` with a name above `file` is that of vulcan or of the board. */
  private static isInOurPackage(opts: { file: string }): boolean {
    let folder = dirname(opts.file);

    for (;;) {
      const manifest: unknown = Fallback.of({
        read: () => {
          return JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
        },
        orElse: undefined,
      });

      if (RecordValue.isRecord(manifest) && typeof manifest['name'] === 'string') {
        return IngestOwnerCommands.PACKAGES.has(manifest['name']);
      }

      if (dirname(folder) === folder) {
        return false;
      }

      folder = dirname(folder);
    }
  }

  /** A flag whose value, if it takes one, is the next word. */
  private static isFlag(word: string): boolean {
    return word.startsWith('-') && !word.includes('=');
  }

  /** The words after `word`, or after the first one the shell makes, which may be it; `undefined` when neither is there. */
  private static after(opts: { words: string[]; word: string }): string[] | undefined {
    const { words, word } = opts;
    const named = words.indexOf(word);
    const at =
      named === -1
        ? words.findIndex((one) => {
            return OwnerWords.isMade({ word: one });
          })
        : named;

    return at === -1 ? undefined : words.slice(at + 1);
  }

  /** `vulcan` or `vulcan-board` by name, path or package spec, or a `cli.js` or `cli.ts` that may be the entry of either. */
  private static isProgram(opts: { word: string }): boolean {
    const name = ShellPrograms.basenameOf(opts).replace(/@[^/]*$/, '');

    return name === 'vulcan' || name === 'vulcan-board' || name === 'cli.js' || name === 'cli.ts';
  }

  private static positionals(opts: { args: string[] }): string[] {
    return opts.args.filter((word, index) => {
      return !word.startsWith('-') && !IngestOwnerCommands.VALUED.has(opts.args[index - 1] ?? '');
    });
  }
}
