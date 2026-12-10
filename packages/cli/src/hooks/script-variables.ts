import type { ISimpleCommand } from './common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellFeeds } from './shell-feeds.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The most words one variable may stand for, and the most commands one line may be read as, before the line asks. */
const MAX_COMBINATIONS = 16;

/** A word that is nothing but one variable: `$V` or `${V}`. */
const WHOLE_VARIABLE = /^\$(?:(\w+)|\{(\w+)\})$/;

/**
 * A script file in a folder an expansion names (`$X/dir/file.ts`): the file is shown, the folder is not. Where the use is in
 * double quotes the value stays one word, so it is read as that file.
 */
const FILE_UNDER_EXPANSION = /^\$(?:\w+|\{[^{}()\s`]*\})(?:\/[\w.@-]+)+\.(?:ts|js|mjs|cjs)$/;

/** The programs that give a variable a value the line does not show, when a word of theirs is its name. */
const SETTERS = new Set([
  'export',
  'declare',
  'typeset',
  'local',
  'readonly',
  'read',
  'mapfile',
  'readarray',
  'getopts',
  'printf',
  'select',
]);

/**
 * A script that `bun` or `node` is given as a variable the same line sets: `V="node_modules/.bin/vulcan config format"; bun $V`,
 * `for f in a.ts b.ts; do bun $f; done`. Each value the line gives it is put in its place, so the guards read the command the
 * shell will run. A variable the line sets in a way it does not show (`read`, `export`, a substitution, a list that is not literal)
 * is a script the line does not name, and it asks; a script file under an expanded folder counts as shown only where the
 * variable is used in double quotes. A variable the line does not set is left as it is.
 */
export class ScriptVariables {
  /** The commands the line runs with each value put in, and whether a script is one the line does not show. */
  static expand(opts: { commands: ISimpleCommand[] }): {
    commands: ISimpleCommand[];
    isUnknown: boolean;
  } {
    const found: ISimpleCommand[] = [];
    let defined: Map<string, string[] | undefined> | undefined;
    let isUnknown = false;

    for (const command of opts.commands) {
      const { name, args, index } = ShellPrograms.programOf({ command });

      if (index === -1 || !['bun', 'node'].includes(ShellPrograms.basenameOf({ word: name }))) {
        continue;
      }

      const at = args.findIndex((word) => !word.startsWith('-'));
      const script = ScriptVariables.nameOf({ command, word: args[at] });

      if (script === undefined) {
        continue;
      }

      defined ??= ScriptVariables.definitionsOf({ commands: opts.commands });

      if (!defined.has(script)) {
        continue;
      }

      // The script word and the words after it that are variables the line sets: each takes each of its values.
      const slots = [index + 1 + at, ...command.words.keys()].filter((position, order, all) => {
        const variable = ScriptVariables.nameOf({ command, word: command.words[position] });

        return (
          position > index &&
          all.indexOf(position) === order &&
          variable !== undefined &&
          defined?.has(variable) === true
        );
      });
      const choices = slots.map((position) => {
        const variable = ScriptVariables.nameOf({ command, word: command.words[position] });

        return variable === undefined ? undefined : defined?.get(variable);
      });

      const isSplit = slots.some((position, order) => {
        const word = command.words[position] ?? '';

        return (
          command.quotedVariables?.get(word) !== true &&
          choices[order]?.some((value) => FILE_UNDER_EXPANSION.test(value)) === true
        );
      });

      if (isSplit || choices.some((values) => values === undefined)) {
        isUnknown = true;
        continue;
      }

      let combinations: string[][] = [[]];

      for (const values of choices) {
        combinations = combinations.flatMap((done) =>
          (values ?? []).map((value) => [...done, value]),
        );

        if (combinations.length > MAX_COMBINATIONS) {
          break;
        }
      }

      if (combinations.length > MAX_COMBINATIONS) {
        isUnknown = true;
        continue;
      }

      for (const combination of combinations) {
        const words = [...command.words];

        for (const [order, position] of slots.entries()) {
          words[position] = combination[order] ?? '';
        }

        const copy: ISimpleCommand = {
          words: words.flatMap((word, position) =>
            slots.includes(position) ? word.split(/\s+/).filter((part) => part !== '') : [word],
          ),
          redirects: command.redirects,
          assignments: [],
        };

        if (command.scope !== undefined) {
          copy.scope = command.scope;
        }

        if (command.carrier !== undefined) {
          copy.carrier = command.carrier;
        }

        found.push(copy);
      }
    }

    return { commands: found, isUnknown };
  }

  /** Whether the line shows what a value is: literal, or a script file under a folder an expansion names. */
  private static isShown(opts: { value: string }): boolean {
    return !OwnerWords.isMade({ word: opts.value }) || FILE_UNDER_EXPANSION.test(opts.value);
  }

  /** The name of the variable a word is wholly, when the shell makes it; `undefined` for any other word. */
  private static nameOf(opts: {
    command: ISimpleCommand;
    word: string | undefined;
  }): string | undefined {
    const { word, command } = opts;
    const match = word === undefined ? null : WHOLE_VARIABLE.exec(word);

    if (
      word === undefined ||
      match === null ||
      !ShellFeeds.isLive({ word, command, isGlob: false })
    ) {
      return undefined;
    }

    return match[1] ?? match[2];
  }

  /**
   * What the line sets each variable to: the values of a plain assignment or of a `for` list that is literal; `undefined` when
   * any setting is not literal, or the line sets the name another way.
   */
  private static definitionsOf(opts: {
    commands: ISimpleCommand[];
  }): Map<string, string[] | undefined> {
    const defined = new Map<string, string[] | undefined>();

    const set = (name: string, values: string[] | undefined): void => {
      const before = defined.get(name);

      defined.set(
        name,
        values === undefined || (defined.has(name) && before === undefined)
          ? undefined
          : [...(before ?? []), ...values],
      );
    };

    for (const command of opts.commands) {
      const [first = '', name = '', word = '', ...list] = command.words;
      const program = ShellPrograms.basenameOf({ word: first });

      if (command.words.length === 0) {
        for (const assignment of command.assignments) {
          const equals = assignment.indexOf('=');
          const value = assignment.slice(equals + 1);

          set(
            assignment.slice(0, equals).replace(/\+$/, ''),
            !ScriptVariables.isShown({ value }) || assignment[equals - 1] === '+'
              ? undefined
              : [value],
          );
        }
      } else if (first === 'for' && /^\w+$/.test(name)) {
        set(
          name,
          word === 'in' && list.every((item) => ScriptVariables.isShown({ value: item }))
            ? list
            : undefined,
        );
      } else if (SETTERS.has(program)) {
        for (const argument of command.words.slice(1)) {
          const target = /^(\w+)/.exec(argument.replace(/^-+\w*/, ''))?.[1];

          if (target !== undefined) {
            set(target, undefined);
          }
        }
      }
    }

    return defined;
  }
}
