import { IngestUdpLimits } from './constants.ts';

interface IBucket {
  left: number;
  at: number;
}

const refilled = (opts: { bucket: IBucket; most: number; perSecond: number; now: number }) => {
  return {
    left: Math.min(
      opts.most,
      opts.bucket.left + (Math.max(0, opts.now - opts.bucket.at) / 1000) * opts.perSecond,
    ),
    at: opts.now,
  };
};

/**
 * What a udp server spends on handshakes: so many a second in all, and so many for one source. A sender with more /64s than
 * the table holds pushes its own out and starts them afresh; only the limit in all holds it.
 */
export class UdpHandshakeLimiter {
  private all: IBucket = { left: IngestUdpLimits.HANDSHAKES_PER_SECOND, at: 0 };
  /** By source, the one used longest ago first. */
  private readonly sources = new Map<string, IBucket>();

  /** Takes one handshake of this source, or says there is none to take; a refusal costs nothing. */
  take(opts: { address: Buffer; now: number }): boolean {
    const key = UdpHandshakeLimiter.sourceOf(opts);
    const all = refilled({
      bucket: this.all,
      most: IngestUdpLimits.HANDSHAKES_PER_SECOND,
      perSecond: IngestUdpLimits.HANDSHAKES_PER_SECOND,
      now: opts.now,
    });
    const own = refilled({
      bucket: this.sources.get(key) ?? { left: IngestUdpLimits.SOURCE_BURST, at: opts.now },
      most: IngestUdpLimits.SOURCE_BURST,
      perSecond: IngestUdpLimits.SOURCE_PER_SECOND,
      now: opts.now,
    });
    const isTaken = all.left >= 1 && own.left >= 1;

    this.all = { ...all, left: all.left - (isTaken ? 1 : 0) };

    // A refusal for the limit in all must not push out the bucket of a source that has spent.
    if (isTaken || this.sources.has(key)) {
      this.sources.delete(key);
      this.sources.set(key, { ...own, left: own.left - (isTaken ? 1 : 0) });
    }

    const [oldest] = this.sources.keys();

    if (this.sources.size > IngestUdpLimits.SOURCES_MAX && oldest !== undefined) {
      this.sources.delete(oldest);
    }

    return isTaken;
  }

  /** An IPv4 address counts whole (its mapped form); of an IPv6 one, the /64 that one host is given. */
  static sourceOf(opts: { address: Buffer }): string {
    const isMapped = opts.address.subarray(0, 12).toString('hex') === '00000000000000000000ffff';

    return opts.address.subarray(0, isMapped ? 16 : 8).toString('hex');
  }
}
