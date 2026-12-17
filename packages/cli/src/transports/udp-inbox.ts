import { UdpConstants } from './constants.ts';

/**
 * The datagrams that came and were not read yet, and one reader waiting for the next. Anyone who can send from the server's
 * address fills it, so it takes only the message types waited for, nothing longer than a datagram may be, and keeps the
 * newest few: a dropped one is sent again.
 */
export class UdpInbox {
  private readonly queue: Buffer[] = [];
  private waiting: ((datagram: Buffer | undefined) => void) | undefined;
  private types: ReadonlySet<number>;

  constructor(opts: { types: number[] }) {
    this.types = new Set(opts.types);
  }

  /** From now on only these types; what waited is forgotten. */
  only(opts: { types: number[] }): void {
    this.types = new Set(opts.types);
    this.queue.length = 0;
  }

  put(datagram: Buffer): void {
    if (datagram.length > UdpConstants.MAX_DATAGRAM_BYTES || !this.types.has(datagram[0] ?? 0)) {
      return;
    }

    if (this.waiting !== undefined) {
      this.waiting(datagram);

      return;
    }

    this.queue.push(datagram);

    if (this.queue.length > UdpConstants.INBOX_DATAGRAMS) {
      this.queue.shift();
    }
  }

  /**
   * The next datagram, or `undefined` after `ms` with none. A wait that is already over gives nothing even with datagrams
   * queued, so a flood cannot put off a deadline or a retransmit.
   */
  take(opts: { ms: number }): Promise<Buffer | undefined> {
    if (opts.ms <= 0) {
      return Promise.resolve(undefined);
    }

    const first = this.queue.shift();

    if (first !== undefined) {
      return Promise.resolve(first);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        return this.waiting?.(undefined);
      }, opts.ms);

      this.waiting = (datagram) => {
        clearTimeout(timer);
        this.waiting = undefined;
        resolve(datagram);
      };
    });
  }
}
