import type { ISimpleCommand, IWriteHit } from './common/index.ts';
import { OwnerWords } from './owner-words.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The most values one loop may give its variable, and the most commands one line may be read as, before the line asks. */
const MAX_COMBINATIONS = 16;

/** A word that is nothing but one variable: `$V` or `${V}`. */
const WHOLE_VARIABLE = /^\$(?:(\w+)|\{(\w+)\})$/;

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
 * The words `bun` and `node` get from an expansion outside quotes. The shell may make several words of one, so
 * `V="node_modules/.bin/vulcan config format"; bun $V` runs a command no guard reads. A variable of an enclosing `for` over
 * literal words is put in with each value, so the guards read what runs; any other such word asks, however the variable was
 * set. A word in double quotes stays one word and is left to the other rules.
 */
export class ScriptVariables {
  /** The commands the loops of the line run, with each value put in. */
  static expand(opts: { commands: ISimpleCommand[] }): ISimpleCommand[] {
    return ScriptVariables.callsOf(opts).flatMap((call) => ScriptVariables.copiesOf({ call }));
  }

  /** One hit when `bun` or `node` get a word the line does not show, or none. */
  static hitsOf(opts: { commands: ISimpleCommand[] }): IWriteHit[] {
    const word = ScriptVariables.callsOf(opts).find((call) => call.unknown !== undefined)?.unknown;

    if (word === undefined) {
      return [];
    }

    return [
      {
        rule: 'V-W-06',
        message: `bun or node get \`${word}\` outside quotes: the shell may make a script and its arguments of it that the line does not show. Write the words out, or put the expansion in double quotes`,
      },
    ];
  }

  private static callsOf(opts: { commands: ISimpleCommand[] }): IScriptCall[] {
    const { commands } = opts;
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

      for (let position = index + 1; position < command.words.length; position += 1) {
        const word = command.words[position] ?? '';

        if (!command.splitWords.has(word)) {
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

        call.unknown ??= word;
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
      const copy: ISimpleCommand = { words, redirects: command.redirects, assignments: [] };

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
