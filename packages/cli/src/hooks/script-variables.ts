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
  /\bIFS=|(?<![\w./-])(?:read|mapfile|readarray|eval|source)(?![\w./-])|(?:^|[;&|\n{])\s*\.\s+\S|(?<![\w-])set\s+--(?![\w-])|\bprintf\s+-v\b|(?:^|[;&|\n{])\s*(?:function\s+[\w-]+\s*(?:\(\s*\))?|[\w-]+\s*\(\s*\))\s*\{/;

/** An assignment as the text of a line writes it, with its value: quoted parts, escapes, substitutions and plain text. */
const ASSIGNED =
  /(?<![\w$-])[A-Za-z_]\w*\+?=((?:\$?'[^']*'|"(?:[^"\\]|\\.)*"|\\.|\$\([^)]*\)?|`[^`]*`?|[^\s;&|<>"'`\\])*)/g;

/** The programs that run what a heredoc gives them. */
const RUNS_ITS_INPUT = new Set(['.', 'bash', 'dash', 'eval', 'ksh', 'sh', 'source', 'ssh', 'zsh']);

/** The options after which `bun` and `node` take code. */
const INLINE_OPTIONS = new Set(['-e', '-p', '--eval', '--print']);

/** A value a plain assignment may give that the shell keeps as one word, as written. */
const PLAIN_VALUE = /^[\w./@:+,-]+$/;

/** What may keep an assignment before it from running. */
const CONDITION = /\|\||\b(?:case|if|until|while)\b/;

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

/** The most calls of `git` one loop is read as. */
const MAX_LOOP_CALLS = 12;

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
  /** The commands the line runs, with each value a loop or a plain assignment gives put in. */
  static expand(opts: { commands: ISimpleCommand[]; text: string }): ISimpleCommand[] {
    return ScriptVariables.callsOf(opts).flatMap((call) => {
      return ScriptVariables.copiesOf({ call });
    });
  }

  /**
   * Each `git` call that has a variable of an enclosing `for` over literal words, as the calls it makes. A list of more
   * than a few is left as written, so that reading it does not use up what a line may ask of git.
   */
  static loopCopiesOf(opts: { commands: ISimpleCommand[] }): Map<ISimpleCommand, ISimpleCommand[]> {
    const { commands } = opts;
    const copies = new Map<ISimpleCommand, ISimpleCommand[]>();
    const open: { name: string; values: string[] }[] = [];

    for (const command of commands) {
      ScriptVariables.trackLoop({ command, open });

      const { name } = ShellPrograms.programOf({ command });

      if (ShellPrograms.basenameOf({ word: name }) !== 'git') {
        continue;
      }

      const slots = command.words.flatMap((word, position) => {
        const match = WHOLE_VARIABLE.exec(word);
        const variable = match?.[1] ?? match?.[2];
        const loop = open.findLast((entry) => {
          return entry.name === variable;
        });

        return variable !== undefined &&
          loop !== undefined &&
          loop.values.length > 0 &&
          !ScriptVariables.isSetElsewhere({ commands, name: variable })
          ? [{ position, values: loop.values }]
          : [];
      });
      const combinations = slots.reduce((count, slot) => {
        return count * slot.values.length;
      }, 1);

      if (slots.length > 0 && combinations <= MAX_LOOP_CALLS) {
        copies.set(
          command,
          ScriptVariables.copiesOf({ call: { command, slots, unknown: undefined } }),
        );
      }
    }

    return copies;
  }

  /** One hit when `bun` or `node` get a word the line does not show, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[]; text: string }): IWriteHit[] {
    const word = ScriptVariables.callsOf(opts).find((call) => {
      return call.unknown !== undefined;
    })?.unknown;

    if (word === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W00-001',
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
        const loop = open.findLast((entry) => {
          return entry.name === variable;
        });

        if (
          variable !== undefined &&
          loop !== undefined &&
          loop.values.length > 0 &&
          !ScriptVariables.isSetElsewhere({ commands, name: variable })
        ) {
          call.slots.push({ position, values: loop.values });
          continue;
        }

        const plain =
          variable === undefined || loop !== undefined
            ? undefined
            : ScriptVariables.plainValueOf({ commands, name: variable, use: command, text });

        if (plain !== undefined) {
          call.slots.push({ position, values: [plain] });
          continue;
        }

        const isOnlyExpansions = ONLY_EXPANSIONS.test(word);

        if (
          isBeforeScript &&
          (isOnlyExpansions ||
            (!isOption && ScriptVariables.mayHoldBlank({ commands, word, text })))
        ) {
          call.unknown ??= word;
        }

        // A word with text of its own, where the script stands, is the script: the words after it are its own.
        isBeforeScript &&= isOnlyExpansions || isOption || isOptionValue;
      }

      const combinations = call.slots.reduce((count, slot) => {
        return count * slot.values.length;
      }, 1);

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
  private static mayHoldBlank(opts: {
    commands: ISimpleCommand[];
    word: string;
    text: string;
  }): boolean {
    const { word } = opts;
    const text = ScriptVariables.shellTextOf(opts);

    if (
      word.includes('$(') ||
      word.includes('`') ||
      SETS_UNSEEN.test(text) ||
      ScriptVariables.hasBlankInBraces({ text })
    ) {
      return true;
    }

    const values = [...text.matchAll(ASSIGNED), ...text.matchAll(LOOP_LIST)];

    if (
      values.some(([, value = '']) => {
        return ScriptVariables.showsBlank({ value });
      })
    ) {
      return true;
    }

    return [...word.matchAll(/\$\{?[=~^]?([A-Za-z_]\w*)/g)].some(([, name = '']) => {
      return new RegExp(`\\$\\{${name}:?=|\\b(?:declare|typeset)\\b[^;\\n]*\\b${name}\\b`).test(
        text,
      );
    });
  }

  /**
   * The line without what the parser read as another language: the heredoc body a command takes as data, and the code
   * given to `bun` or `node` after `-e` or `-p`. Their `name="a b"` sets no variable. A part is left out only where the
   * line holds it once, so no other copy of the same text goes with it.
   */
  private static shellTextOf(opts: { commands: ISimpleCommand[]; text: string }): string {
    let { text } = opts;
    // A shell that runs a file may run the one a heredoc of this line wrote, so then no heredoc body is left out.
    const runsFile = opts.commands.some((command) => {
      const { name, args } = ShellPrograms.programOf({ command });

      return (
        RUNS_ITS_INPUT.has(ShellPrograms.basenameOf({ word: name })) &&
        args.some((word) => {
          return !word.startsWith('-');
        })
      );
    });

    for (const command of opts.commands) {
      const { name, args } = ShellPrograms.programOf({ command });
      const program = ShellPrograms.basenameOf({ word: name });
      const spans: string[] = [];

      if (command.heredoc !== undefined && !runsFile && !RUNS_ITS_INPUT.has(program)) {
        spans.push(command.heredoc);
      }

      if (['bun', 'node'].includes(program)) {
        const at = args.findIndex((word) => {
          return INLINE_OPTIONS.has(word);
        });

        if (at !== -1) {
          spans.push(`'${args[at + 1] ?? ''}'`);
        }
      }

      for (const span of spans) {
        const start = text.indexOf(span);

        if (span.length > 2 && start !== -1 && start === text.lastIndexOf(span)) {
          text = text.slice(0, start) + text.slice(start + span.length);
        }
      }
    }

    return text;
  }

  /** Whether a `${…}` of the line, read as one unit, holds a blank or replaces text, so what it makes may hold one. */
  private static hasBlankInBraces(opts: { text: string }): boolean {
    const { text } = opts;

    for (let start = text.indexOf('${'); start !== -1; start = text.indexOf('${', start + 2)) {
      let depth = 0;
      let end = start + 1;

      for (; end < text.length; end += 1) {
        depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;

        if (depth === 0) {
          break;
        }
      }

      const unit = text.slice(start, end + 1);

      if (/\s/.test(unit) || /^\$\{[#!=~^]?\w+(?:\[[^\]]*\])?\//.test(unit)) {
        return true;
      }
    }

    return false;
  }

  /** Whether the text of a value holds a quoted or escaped blank, or a substitution, whose output may hold one. */
  private static showsBlank(opts: { value: string }): boolean {
    const parts = opts.value.match(QUOTED) ?? [];

    return (
      /\$\(|`|\\\s/.test(opts.value) ||
      parts.some((part) => {
        return /\s/.test(part) || (part.startsWith('$') && part.includes('\\'));
      })
    );
  }

  /** Keeps `open` the loops around a command: a `for` over literal words with its values, any other loop with none. */
  private static trackLoop(opts: {
    command: ISimpleCommand;
    open: { name: string; values: string[] }[];
  }): void {
    const { command, open } = opts;
    const at = command.words.findIndex((word) => {
      return !BEFORE_LOOP.has(word);
    });
    const [first = '', name = '', word = '', ...list] = command.words.slice(Math.max(at, 0));

    if (first === 'done') {
      open.pop();
    }

    if (!LOOPS.has(first)) {
      return;
    }

    const isLiteral =
      first === 'for' &&
      word === 'in' &&
      list.every((item) => {
        return !OwnerWords.isMade({ word: item });
      });

    open.push({
      name: first === 'for' ? name : '',
      values: isLiteral ? list : [],
    });
  }

  /** Whether the line may give a loop variable another value than its list does, or split its values another way. */
  private static isSetElsewhere(opts: {
    commands: ISimpleCommand[];
    name: string;
    /** The one assignment that is allowed to set it. */
    except?: ISimpleCommand;
  }): boolean {
    const setting = new RegExp(`^(?:${opts.name}|IFS)(?:\\+?=|\\[)|\\$\\{${opts.name}:?=`);

    return opts.commands.some((command) => {
      if (command === opts.except) {
        return false;
      }

      const program = ShellPrograms.basenameOf({ word: ShellPrograms.programOf({ command }).name });
      const isHeader = command.words.includes('for');

      return (
        SETS_ANYTHING.has(program) ||
        [...command.assignments, ...command.words].some((word) => {
          return setting.test(word);
        }) ||
        (!isHeader && command.words.includes(opts.name))
      );
    });
  }

  /**
   * The value of a variable the line sets once, by a plain assignment of one literal word that always runs before the use:
   * alone, after the start of the line, a `;` or a newline, with nothing before it that could skip it.
   */
  static plainValueOf(opts: {
    commands: ISimpleCommand[];
    name: string;
    use: ISimpleCommand;
    text: string;
  }): string | undefined {
    const { commands, name, use, text } = opts;
    const prefix = `${name}=`;
    const [definition, ...others] = commands.filter((command) => {
      return (
        command.words.length === 0 &&
        command.assignments.some((word) => {
          return word.startsWith(prefix);
        })
      );
    });

    if (
      definition === undefined ||
      others.length > 0 ||
      definition.assignments.length !== 1 ||
      definition.scope !== use.scope ||
      // The header of a `for` or `select` loop sets its variable too.
      commands.some((command) => {
        return command.words.some((word, position) => {
          return (word === 'for' || word === 'select') && command.words[position + 1] === name;
        });
      }) ||
      commands.indexOf(definition) > commands.indexOf(use) ||
      ScriptVariables.isSetElsewhere({ commands, name, except: definition })
    ) {
      return undefined;
    }

    const value = definition.assignments[0]?.slice(prefix.length) ?? '';
    const written = new RegExp(
      `(?:^|[;\\n])[ \\t]*${name}=["']?[^\\s;&|"']*["']?[ \\t]*(?=$|[;\\n]|&&)`,
    ).exec(text);

    if (
      !PLAIN_VALUE.test(value) ||
      written === null ||
      CONDITION.test(text.slice(0, written.index))
    ) {
      return undefined;
    }

    return value;
  }

  private static copiesOf(opts: { call: IScriptCall }): ISimpleCommand[] {
    const { command, slots } = opts.call;

    if (slots.length === 0) {
      return [];
    }

    let combinations: string[][] = [command.words];

    // From the last slot, so that a value of several words does not move the positions still to fill.
    const reversedSlots = slots.toReversed();

    for (const slot of reversedSlots) {
      combinations = combinations.flatMap((words) => {
        return slot.values.map((value) => {
          return words.toSpliced(
            slot.position,
            1,
            ...value.split(/\s+/).filter((part) => {
              return part !== '';
            }),
          );
        });
      });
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
