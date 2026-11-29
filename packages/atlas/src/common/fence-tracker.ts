/** Up to three spaces of indent, a run of three or more backticks or tildes, then the rest of the line. */
const FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * Tracks whether the current line sits inside a ``` or ~~~ fence - what a line there says is text.
 * CommonMark's rule, as okf's `unfencedLines` reads it: a fence closes only on a run of the same
 * character, at least as long, with nothing after it.
 */
export class FenceTracker {
  private open = '';
  private consumed = 0;
  private openedAt = 0;

  /** Whether the line belongs to a fence: the line that opens it, one inside it, or the one that closes it. */
  consume(opts: { line: string }): boolean {
    const fence = FENCE_PATTERN.exec(opts.line);

    this.consumed += 1;

    if (this.open !== '') {
      if (
        fence !== null &&
        fence[1][0] === this.open[0] &&
        fence[1].length >= this.open.length &&
        fence[2].trim() === ''
      ) {
        this.open = '';
      }

      return true;
    }

    // A backtick fence's info string holds no backtick; a line that does is inline code.
    if (fence === null || (fence[1][0] === '`' && fence[2].includes('`'))) {
      return false;
    }

    this.open = fence[1];
    this.openedAt = this.consumed;

    return true;
  }

  /** Whether a fence opened earlier has not yet closed, as of the last `consume()` call - unlike `consume()`'s own return value, this reads `false` again on the very line that closes it. */
  isOpen(): boolean {
    return this.open !== '';
  }

  /** The 1-based line, counted over every line consumed, the fence still open was opened on. */
  openedOn(): number | undefined {
    return this.isOpen() ? this.openedAt : undefined;
  }
}
