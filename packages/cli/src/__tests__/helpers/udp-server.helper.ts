import type { TUdpAck } from '../../transports/udp-batches.ts';
import type { IUdpPart, TUdpUnit } from '../../transports/types.ts';
import { UdpConstants } from '../../transports/constants.ts';

/** What a server does with one part: `held` is the last part waiting for the others, `ignored` gets no ack. */
export type TPartAnswer = 'buffered' | 'held' | 'complete' | 'lost' | 'ignored';

interface IOpenEvent {
  id: string;
  project: string;
  seq: number;
  of: number;
  round: number;
  parts: Map<number, Buffer>;
  /** The batch of the last part, waiting for the others. */
  held: number | undefined;
}

const DATA = /^[A-Za-z0-9+/]*={0,2}$/;

/** The reassembly of one session as the protocol asks of a server. */
export class UdpReassembly {
  line: string | undefined;
  /** The batch of a last part that was held, once its event is whole. */
  released: number | undefined;

  private open: IOpenEvent | undefined;
  private committed: string | undefined;
  /** A dropped event id with the round that was lost: only a later round starts it afresh. */
  private readonly dropped = new Map<string, number>();

  feed(opts: { part: IUdpPart; batch: number }): TPartAnswer {
    const { part, batch } = opts;
    const bytes = UdpReassembly.bytesOf({ part });

    this.released = undefined;

    if (bytes === undefined) {
      return 'ignored';
    }

    if (part.id === this.committed) {
      return 'buffered';
    }

    if (part.round <= (this.dropped.get(part.id) ?? 0)) {
      return 'lost';
    }

    if (this.open?.id === part.id && part.round > this.open.round) {
      this.open = undefined;
    }

    this.open ??= { ...part, parts: new Map(), held: undefined };

    const { open } = this;

    if (open.id !== part.id) {
      return 'ignored';
    }

    if (part.round < open.round) {
      return 'lost';
    }

    const had = open.parts.get(part.index);

    if (
      part.of !== open.of ||
      part.project !== open.project ||
      part.seq !== open.seq ||
      (had !== undefined && !had.equals(bytes))
    ) {
      this.drop();

      return 'lost';
    }

    open.parts.set(part.index, bytes);

    if (open.parts.size === open.of) {
      this.line = Buffer.concat(
        Array.from({ length: open.of }, (_, at) => open.parts.get(at + 1) ?? Buffer.alloc(0)),
      ).toString('utf8');
      this.committed = open.id;
      this.released = open.held;
      this.open = undefined;

      return 'complete';
    }

    if (part.index !== part.of) {
      return 'buffered';
    }

    open.held = batch;

    return 'held';
  }

  /** What a timeout or a rotation does with the event on the way. */
  drop(): void {
    if (this.open !== undefined) {
      this.dropped.set(this.open.id, this.open.round);
      this.open = undefined;
    }
  }

  private static bytesOf(opts: { part: IUdpPart }): Buffer | undefined {
    const { index, of, data } = opts.part;

    if (of < 2 || of > UdpConstants.MAX_PARTS || index < 1 || index > of || !DATA.test(data)) {
      return undefined;
    }

    const bytes = Buffer.from(data, 'base64');
    const isRightLength =
      index === of
        ? bytes.length >= 1 && bytes.length <= UdpConstants.PART_BYTES
        : bytes.length === UdpConstants.PART_BYTES;

    return isRightLength ? bytes : undefined;
  }
}

/** A server of the batch protocol: what it counts, and what it says in each ack. */
export class UdpServerModel {
  readonly stored = new Map<number, string>();
  readonly reassembly = new UdpReassembly();

  private base = 0;
  private readonly counted = new Set<number>();
  private readonly flagged = new Set<number>();

  constructor(private readonly refuses: (seq: number) => string | undefined = () => undefined) {}

  receive(opts: { batch: number; unit: TUdpUnit }): TUdpAck | undefined {
    const { batch, unit } = opts;

    if (batch > this.base + 64) {
      return undefined;
    }

    const rejected: { seq: number; reason: string }[] = [];
    let isCounted = true;

    if ('events' in unit) {
      for (const { seq, event } of unit.events) {
        const reason = this.refuses(seq);

        if (reason === undefined) {
          this.stored.set(seq, JSON.stringify(event));
        } else {
          rejected.push({ seq, reason });
        }
      }
    } else {
      const answer = this.reassembly.feed({ part: unit.part, batch });

      if (answer === 'ignored') {
        return undefined;
      }

      isCounted = answer !== 'held';

      if (answer === 'lost') {
        rejected.push({ seq: unit.part.seq, reason: 'fragment_lost' });
      }

      if (answer === 'complete') {
        this.stored.set(unit.part.seq, this.reassembly.line ?? '');

        if (this.reassembly.released !== undefined) {
          this.counted.add(this.reassembly.released);
        }
      }
    }

    if (isCounted) {
      this.counted.add(batch);
    }

    if (rejected.length > 0) {
      this.flagged.add(batch);
    }

    while (this.counted.has(this.base + 1)) {
      this.base += 1;
    }

    const got = [...this.counted].filter((one) => one > this.base);

    return {
      v: 1,
      status: 200,
      batch,
      base: this.base,
      got,
      flagged: [...this.flagged].filter((one) => one > this.base - 64),
      rejected,
      retryMs: 0,
    };
  }
}
