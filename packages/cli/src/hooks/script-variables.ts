import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The most values one loop may give its variable, and the most commands one line may be read as, before the line asks. */
const MAX_COMBINATIONS = 16;

/** A word that is nothing but one variable: `$V` or `${V}`. */
const WHOLE_VARIABLE = /^\$(?:(\w+)|\{(\w+)\})$/;

/** A word made of nothing but expansions: `$V`, `$V$E`, `${=a}`, `$(cmd)`, `"$@"`. */
const ONLY_EXPANSIONS = /^(?:\$(?:\w+|\{[^{}]*\}|\([\s\S]*\)|[@*#?!$-]|[=~^]\w+)|`[\s\S]*`)+$/;

/** The words before the script that are not the script: the subcommands that take one, and the VULCAN CLI itself. */
const BEFORE_SCRIPT = /^(?:run|test|x)$|(?:^|\/)vulcan$|(?:^|\/)cli\.ts$/;

/**
 * What sets a variable without showing its value on the line: `IFS=`, `read`, `mapfile`, `set --`, `printf -v`, `eval`, or
 * the definition of a function.
 */
const SETS_UNSEEN =
  /\bIFS=|(?<![\w./-])(?:read|mapfile|readarray|eval)(?![\w./-])|(?<![\w-])set\s+--(?![\w-])|\bprintf\s+-v\b|(?:^|[;&|\n{])\s*(?:function\s+[\w-]+\s*(?:\(\s*\))?|[\w-]+\s*\(\s*\))\s*\{/;

/** An assignment as the text of a line writes it, with its value: quoted parts, escapes, substitutions and plain text. */
const ASSIGNED =
  /(?<![\w$-])[A-Za-z_]\w*\+?=((?:\$?'[^']*'|"(?:[^"\\]|\\.)*"|\\.|\$\([^)]*\)?|`[^`]*`?|[^\s;&|<>"'`\\])*)/g;

/**
 * A heredoc whose opening line names no shell, with its body: the opening line is kept, the body goes.
 */
const DATA_HEREDOC =
  /^((?![^\n]*\b(?:bash|dash|eval|ksh|sh|source|ssh|zsh)\b)[^\n]*<<-?[ \t]*\\?['"]?(\w+)['"]?[^\n]*\n)[\s\S]*?\n[ \t]*\2(?=\n|$)/gm;

/** The JavaScript given to `bun` or `node` on the line, in single quotes, after its option. */
const INLINE_CODE = /\b((?:bun|node)\s+(?:-e|-p|--eval|--print)\s+)'[^']*'/g;

/** The list of a `for` loop as the text of a line writes it. */
const LOOP_LIST = /\bfor\s+\w+\s+in\b([^;\n]*)/g;

/** The quoted parts of a value. */
const QUOTED = /\$?'[^']*'|"(?:[^"\\]|\\.)*"/g;

/** The shell words that may stand before the opening of a loop. */
const BEFORE_LOOP = new Set(['!', '{', 'do', 'elif', 'else', 'if', 'then']);

/** The words that open what `done` closes. */
const LOOPS = new Set(['for', 'select', 'until', 'while']);

/** The commands that run text which may set any variable. */
const SETS_ANYTHING = new Set(['.', 'eval', 'source']);

/** One command `bun` or `node` run, as far as its expanded words go. */
interface IScriptCall {
  command: ISimpleCommand;
  /** Where a variable of an enclosing literal loop stands, with the values it takes. */
  slots: { position: number; values: string[] }[];
  /** A word the shell expands that no loop shows. */
  unknown: string | undefined;
}

/**
 * The script `bun` and `node` get from an expansion outside quotes. The shell may make several words of one, so
 * `V="node_modules/.bin/vulcan config format"; bun $V` runs a command no guard reads, and so does `bun $R/x.ts` when
 * `R` ends in a blank. A variable of an enclosing `for` over literal words is put in with each value, so the guards read
 * what runs; any other such word before the script, or the script itself, asks, however the variable was set. The words
 * after the script are its own. A word in double quotes stays one word and is left to the other rules.
 */
export class ScriptVariables {
  /** The commands the loops of the line run, with each value put in. */
  static expand(opts: { commands: ISimpleCommand[] }): ISimpleCommand[] {
    return ScriptVariables.callsOf({ ...opts, text: '' }).flatMap((call) =>
      ScriptVariables.copiesOf({ call }),
    );
  }

  /** One hit when `bun` or `node` get a word the line does not show, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const word = ScriptVariables.callsOf(opts).find((call) => call.unknown !== undefined)?.unknown;

    if (word === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `bun or node get \`${word}\` outside quotes where the script stands: the shell may make a script and its arguments of it that the line does not show. Write the words out, or put the expansion in double quotes`,
      },
    ];
  }

  private static callsOf(opts: { commands: ISimpleCommand[]; text: string }): IScriptCall[] {
    const { commands, text } = opts;
    const calls: IScriptCall[] = [];
    const open: { name: string; values: string[] }[] = [];

    for (const command of commands) {
      ScriptVariables.trackLoop({ command, open });

      const { name, index } = ShellPrograms.programOf({ command });

      if (
        index === -1 ||
        command.splitWords === undefined ||
        !['bun', 'node'].includes(ShellPrograms.basenameOf({ word: name }))
      ) {
        continue;
      }

      const call: IScriptCall = { command, slots: [], unknown: undefined };

      let isBeforeScript = true;

      for (let position = index + 1; position < command.words.length; position += 1) {
        const word = command.words[position] ?? '';
        const previous = position - 1 > index ? (command.words[position - 1] ?? '') : '';
        const isOptionValue = previous.startsWith('-') && !previous.includes('=');
        const isOption = word.startsWith('-');

        if (!command.splitWords.has(word)) {
          isBeforeScript &&= isOption || isOptionValue || BEFORE_SCRIPT.test(word);
          continue;
        }

        const match = WHOLE_VARIABLE.exec(word);
        const variable = match?.[1] ?? match?.[2];
        const loop = open.findLast((entry) => entry.name === variable);

        if (
          variable !== undefined &&
          loop !== undefined &&
          loop.values.length > 0 &&
          !ScriptVariables.isSetElsewhere({ commands, name: variable })
        ) {
          call.slots.push({ position, values: loop.values });
          continue;
        }

        const isOnlyExpansions = ONLY_EXPANSIONS.test(word);

        if (
          isBeforeScript &&
          (isOnlyExpansions || (!isOption && ScriptVariables.mayHoldBlank({ word, text })))
        ) {
          call.unknown ??= word;
        }

        // A word with text of its own, where the script stands, is the script: the words after it are its own.
        isBeforeScript &&= isOnlyExpansions || isOption || isOptionValue;
      }

      const combinations = call.slots.reduce((count, slot) => count * slot.values.length, 1);

      if (combinations > MAX_COMBINATIONS) {
        call.unknown ??= command.words[call.slots[0]?.position ?? 0];
        call.slots = [];
      }

      calls.push(call);
    }

    return calls;
  }

  /**
   * Whether the line itself may give a word with text of its own (`$R/x.ts`) a blank that splits it: a substitution in the
   * word, a way of setting a variable that shows no value, or any assignment or `for` list of the line that holds a blank
   * or a substitution. Any name counts, so a blank handed from one variable to another needs no tracking. The line is read
   * as text, so what a string given to a shell sets counts too. A value from the environment is not made by this line.
   */
  private static mayHoldBlank(opts: { word: string; text: string }): boolean {
    const { word } = opts;
    // A heredoc body given to no shell and the code of `bun -e` are another language: their `name="a b"` sets no variable.
    const text = opts.text.replace(DATA_HEREDOC, '$1').replace(INLINE_CODE, '$1');

    if (word.includes('$(') || word.includes('`') || SETS_UNSEEN.test(text)) {
      return true;
    }

    const values = [...text.matchAll(ASSIGNED), ...text.matchAll(LOOP_LIST)];

    if (values.some(([, value = '']) => ScriptVariables.showsBlank({ value }))) {
      return true;
    }

    return [...word.matchAll(/\$\{?[=~^]?([A-Za-z_]\w*)/g)].some(([, name = '']) =>
      new RegExp(`\\$\\{${name}:?=|\\b(?:declare|typeset)\\b[^;\\n]*\\b${name}\\b`).test(text),
    );
  }

  /** Whether the text of a value holds a quoted or escaped blank, or a substitution, whose output may hold one. */
  private static showsBlank(opts: { value: string }): boolean {
    const parts = opts.value.match(QUOTED) ?? [];

    return (
      /\$\(|`|\\\s/.test(opts.value) ||
      parts.some((part) => /\s/.test(part) || (part.startsWith('$') && part.includes('\\')))
    );
  }

  /** Keeps `open` the loops around a command: a `for` over literal words with its values, any other loop with none. */
  private static trackLoop(opts: {
    command: ISimpleCommand;
    open: { name: string; values: string[] }[];
  }): void {
    const { command, open } = opts;
    const at = command.words.findIndex((word) => !BEFORE_LOOP.has(word));
    const [first = '', name = '', word = '', ...list] = command.words.slice(Math.max(at, 0));

    if (first === 'done') {
      open.pop();
    }

    if (!LOOPS.has(first)) {
      return;
    }

    const isLiteral =
      first === 'for' && word === 'in' && list.every((item) => !OwnerWords.isMade({ word: item }));

    open.push({
      name: first === 'for' ? name : '',
      values: isLiteral ? list : [],
    });
  }

  /** Whether the line may give a loop variable another value than its list does, or split its values another way. */
  private static isSetElsewhere(opts: { commands: ISimpleCommand[]; name: string }): boolean {
    const setting = new RegExp(`^(?:${opts.name}|IFS)(?:\\+?=|\\[)|\\$\\{${opts.name}:?=`);

    return opts.commands.some((command) => {
      const program = ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command }).name });
      const isHeader = command.words.includes('for');

      return (
        SETS_ANYTHING.has(program) ||
        [...command.assignments, ...command.words].some((word) => setting.test(word)) ||
        (!isHeader && command.words.includes(opts.name))
      );
    });
  }

  private static copiesOf(opts: { call: IScriptCall }): ISimpleCommand[] {
    const { command, slots } = opts.call;

    if (slots.length === 0) {
      return [];
    }

    let combinations: string[][] = [command.words];

    // From the last slot, so that a value of several words does not move the positions still to fill.
    for (const slot of slots.toReversed()) {
      combinations = combinations.flatMap((words) =>
        slot.values.map((value) =>
          words.toSpliced(slot.position, 1, ...value.split(/\s+/).filter((part) => part !== '')),
        ),
      );
    }

    return combinations.map((words) => {
      // The redirects stay on the command as written, which is checked with what the line sets.
      const copy: ISimpleCommand = { words, redirects: [], assignments: [] };

      if (command.scope !== undefined) {
        copy.scope = command.scope;
      }

      if (command.carrier !== undefined) {
        copy.carrier = command.carrier;
      }

      return copy;
    });
  }
}
