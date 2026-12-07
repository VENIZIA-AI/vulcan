import { UdpConstants } from './constants.ts';

const WORD_BITS = 32;

/**
 * The counters seen in one direction of one session: those from the highest down to `REPLAY_WINDOW - 1` below it, one bit
 * each. Ask `isFresh` before a datagram is decrypted and `mark` only once its tag has verified, so a forged one moves
 * nothing.
 */
export class UdpReplayWindow {
  /** A ring: a counter has the bit at its remainder by the window, so no bit is ever moved. */
  private readonly words = new Uint32Array(UdpConstants.REPLAY_WINDOW / WORD_BITS);
  private highest: number | undefined;

  isFresh(opts: { counter: number }): boolean {
    const { counter } = opts;

    if (!Number.isInteger(counter) || counter < 0 || counter >= UdpConstants.COUNTER_LIMIT) {
      return false;
    }

    if (this.highest === undefined || counter > this.highest) {
      return true;
    }

    if (this.highest - counter >= UdpConstants.REPLAY_WINDOW) {
      return false;
    }

    const { word, bit } = UdpReplayWindow.placeOf({ counter });

    return ((this.words[word] ?? 0) & bit) === 0;
  }

  /** Does nothing for a counter that is not fresh. */
  mark(opts: { counter: number }): void {
    if (!this.isFresh(opts)) {
      return;
    }

    const { counter } = opts;

    if (this.highest === undefined || counter > this.highest) {
      this.advance({ to: counter });
    }

    const { word, bit } = UdpReplayWindow.placeOf({ counter });

    this.words[word] = (this.words[word] ?? 0) | bit;
  }

  /** Clears the places of the counters the window takes in, all of them at once for a jump of a window or more. */
  private advance(opts: { to: number }): void {
    const from = this.highest;

    this.highest = opts.to;

    if (from === undefined || opts.to - from >= UdpConstants.REPLAY_WINDOW) {
      this.words.fill(0);

      return;
    }

    for (let counter = from + 1; counter <= opts.to; counter += 1) {
      const { word, bit } = UdpReplayWindow.placeOf({ counter });

      this.words[word] = (this.words[word] ?? 0) & ~bit;
    }
  }

  private static placeOf(opts: { counter: number }): { word: number; bit: number } {
    const at = opts.counter % UdpConstants.REPLAY_WINDOW;

    return { word: Math.floor(at / WORD_BITS), bit: 1 << (at % WORD_BITS) };
  }
}
