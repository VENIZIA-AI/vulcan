import type { ICommandInput, IShellLayout, ISimpleCommand } from './common/index.ts';
import { ShellWords } from './shell-words.ts';

/** A redirect operator: its characters, and where the text after it starts. */
interface IRedirectOperator {
  value: string;
  end: number;
  /** `<&` and `>&`, whose operand may be a descriptor to duplicate or `-` to close one. */
  isDuplicate: boolean;
}

type TRedirectOperand = ReturnType<typeof ShellWords.readWord>;

/** An operand of `<&` or `>&` that names a descriptor or closes one, and no file. */
const DESCRIPTOR = /^(?:\d+-?|-)$/;

/**
 * Redirects as bash reads them. One may stand between any two words of a command, so neither its operator nor its
 * operand is a word: every reader of a line skips both with this class.
 */
export class ShellRedirects {
  /** Whether a word right before `<` or `>` names its descriptor (`2>file`, `{fd}<file`). */
  static isDescriptorName(opts: { word: string }): boolean {
    return /^(?:\d+|\{[A-Za-z_]\w*\})$/.test(opts.word);
  }

  /** The input of `command`, made empty on its first use. */
  static inputOf(opts: { command: ISimpleCommand }): ICommandInput {
    opts.command.input ??= { files: [], texts: [], hasHeredoc: false };

    return opts.command.input;
  }

  /** The operator at `from`, a `<`, a `>` or the `&` of `&>`; a backslash-newline may split it. */
  static operatorAt(opts: { text: string; from: number }): IRedirectOperator {
    const { text } = opts;
    let value = '';
    let end = opts.from;

    const take = (characters: string): boolean => {
      const at = ShellRedirects.pastJoins({ text, from: end });
      const found = at < text.length && characters.includes(text[at] ?? '');

      if (found) {
        value += text[at];
        end = at + 1;
      }

      return found;
    };

    take('&');

    if (take('<')) {
      if (take('<')) {
        take('<-');
      } else {
        take('>&');
      }
    } else {
      while (take('>|')) {
        // `>`, `>>`, `>|`
      }

      take('&');
    }

    return { value, end, isDuplicate: value === '<&' || value.endsWith('>&') };
  }

  /**
   * The operand after an operator: a word, a process substitution (`< <(cmd)`), or the `-` that alone closes a
   * descriptor (bash runs `git >&-push` as `git push`).
   */
  static operandAt(opts: {
    text: string;
    from: number;
    layout: IShellLayout;
    isDuplicate: boolean;
  }): TRedirectOperand {
    const { text, layout } = opts;
    let cursor = opts.from;

    for (;;) {
      cursor = ShellRedirects.pastJoins({ text, from: cursor });

      if (text[cursor] !== ' ' && text[cursor] !== '\t') {
        break;
      }

      cursor += 1;
    }

    if (opts.isDuplicate && text[cursor] === '-') {
      return { value: '-', next: cursor + 1, nested: [], hasLiteralDollar: false };
    }

    const isProcess = (text[cursor] === '<' || text[cursor] === '>') && text[cursor + 1] === '(';
    const close = isProcess ? layout.closes.get(cursor) : undefined;

    if (close !== undefined) {
      return {
        value: text.slice(cursor, close + 1),
        next: close + 1,
        nested: [text.slice(cursor + 2, close)],
        hasLiteralDollar: false,
      };
    }

    return ShellWords.readWord({ text, from: cursor, layout });
  }

  /** Puts an operand where the guards look for it: a text fed to the command, a file it reads, or one it writes. */
  static record(opts: {
    command: ISimpleCommand;
    operator: IRedirectOperator;
    operand: TRedirectOperand;
  }): void {
    const { command, operator, operand } = opts;
    const { value } = operand;

    if (operator.value === '<<<') {
      ShellRedirects.inputOf({ command }).texts.push(value);

      return;
    }

    if (value === '' || (operator.isDuplicate && DESCRIPTOR.test(value))) {
      return;
    }

    // `<&word` with a word that is no descriptor fails in bash, but only after the word is expanded.
    if (operator.value.startsWith('<')) {
      ShellRedirects.inputOf({ command }).files.push(value);
    }

    // `<>` opens the file for reading and writing: it is a write target too. `>&file` writes it, as `&>file` does.
    if (operator.value.includes('>')) {
      command.redirects.push(value);
    }

    if (operator.value !== '<&') {
      ShellWords.markLiteralDollar({ command, value, read: operand });
    }

    if (operator.isDuplicate && operator.value !== '<&' && /[$`]/.test(value)) {
      (command.copies ??= []).push(value);
    }
  }

  /** The first position from `from` that is not a backslash-newline, which joins two lines into one. */
  private static pastJoins(opts: { text: string; from: number }): number {
    let at = opts.from;

    while (opts.text[at] === '\\' && opts.text[at + 1] === '\n') {
      at += 2;
    }

    return at;
  }
}
