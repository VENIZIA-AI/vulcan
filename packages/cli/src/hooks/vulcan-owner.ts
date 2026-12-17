import { ConfigConstants } from '../config/common/index.ts';
import { LayoutConstants } from '../layout/common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The `vulcan` commands only the owner runs, wherever the shell of an agent is. */
export class VulcanOwnerCommands {
  /** The flags of `vulcan event ship` that only the owner runs: each rewinds or drops what was delivered. */
  private static readonly SHIP_OWNER_FLAGS: ReadonlySet<string> = new Set([
    '--forget',
    '--backfill',
    '--resume',
  ]);

  /** The file those flags rewrite through vulcan: the cursors, dead letters and loss records of the event log. */
  private static readonly SHIP_STATE_FILE = '.agents/local/vulz.db';

  private static readonly SHIP_MESSAGE =
    'vulcan event ship --forget, --backfill and --resume rewind or drop what was delivered: the owner runs it (! vulcan event ship <name> --forget | --backfill <time> | --resume)';

  /** Whether a word names the vulcan program: `vulcan`, a path or a package spec that ends in it, or the package entry file. */
  private static isVulcan(opts: { word: string }): boolean {
    return (
      ShellPrograms.basenameOf(opts).replace(/@[^/]*$/, '') === 'vulcan' ||
      /(^|\/)entry\/cli\.ts$/.test(opts.word)
    );
  }

  /**
   * The `vulcan` forms only the owner runs, each with the file it writes: the config for `config format` (it writes unless it is given
   * `--check`), for `config codemod ... --write` and for `migrate apply`, with the first module for the codemods, the layout baseline for
   * `check layout --write-baseline` (it accepts every finding there is, which is the owner's policy), and the event database for the owner
   * flags of `event ship`. They are refused whatever folder the shell is in, as vulcan finds the project by walking up. A word the shell
   * makes, or words `xargs` adds, may be any of those, so they are refused too. The program is `vulcan` itself or its entry file, or
   * `bun`, `bunx`, `node` or `npx` given one, or given a script word the shell makes.
   */
  static writesOf(opts: {
    program: string;
    name: string;
    args: string[];
    isFed: boolean;
  }): { word: string; message: string }[] {
    const { name, args, isFed } = opts;
    const isDirect = VulcanOwnerCommands.isVulcan({ word: opts.program });
    const named = isDirect
      ? -1
      : args.slice(0, 3).findIndex((word) => {
          return VulcanOwnerCommands.isVulcan({ word });
        });
    // The script a runner is given may be vulcan when the shell makes its name.
    const at = named === -1 && !isDirect ? OwnerWords.madeScriptAt({ name, args }) : named;
    // Only a guess that it is vulcan: a made word after it is no reason to refuse, as one after `vulcan` itself is.
    const isGuess = named === -1 && !isDirect;

    if (!isDirect && (at === -1 || !['bun', 'bunx', 'node', 'npx'].includes(name))) {
      return [];
    }

    const [scope, action, ...rest] = args.slice(at + 1);
    const config = `${ConfigConstants.DIRECTORY}/${ConfigConstants.FILE}`;

    const writes = (...words: string[]) => {
      return words.map((word) => {
        return { word, message: `vulcan writes ${word}` };
      });
    };

    const codemods = writes(config, `${ConfigConstants.DIRECTORY}/vulcan/index.mts`);

    const isMade = (word: string | undefined): boolean => {
      return OwnerWords.isMade({ word });
    };

    const isOpen = (words: (string | undefined)[]): boolean => {
      return isFed || words.some(isMade);
    };

    const ship = [
      { word: VulcanOwnerCommands.SHIP_STATE_FILE, message: VulcanOwnerCommands.SHIP_MESSAGE },
    ];

    // A word made by the shell where the scope would stand may be any scope, with all that it takes.
    if (isMade(scope) && !isGuess) {
      return [...ship, ...codemods];
    }

    // `event ship <name> --forget|--backfill|--resume` drops or rewinds what was delivered. The plain run and `--wake` only send.
    if (scope === 'event') {
      // A word made by the shell may be `ship` with its flags.
      if (isMade(action)) {
        return ship;
      }

      const hasFlag = rest.some((word) => {
        return VulcanOwnerCommands.SHIP_OWNER_FLAGS.has(word);
      });

      return (action === 'ship' || (action === undefined && isFed)) && (hasFlag || isOpen(rest))
        ? ship
        : [];
    }

    // `migrate apply` runs the codemods of a migration, which write the config (and stage what they wrote).
    if (scope === 'migrate') {
      return action === 'apply' || isOpen([action]) ? codemods : [];
    }

    if (scope === 'check' && (action === 'layout' || isMade(action))) {
      const isWrite = rest.includes('--write-baseline') || rest.some(isMade);

      return isWrite ? writes(LayoutConstants.BASELINE_FILE) : [];
    }

    if (scope !== 'config') {
      return [];
    }

    // A word made by the shell may be `format` or `codemod` with its `--write`.
    if (isMade(action)) {
      return codemods;
    }

    if (action === 'format') {
      return rest.includes('--check') ? [] : writes(config);
    }

    return (action === 'codemod' && (rest.includes('--write') || isOpen(rest))) ||
      (action === undefined && isFed)
      ? codemods
      : [];
  }
}
