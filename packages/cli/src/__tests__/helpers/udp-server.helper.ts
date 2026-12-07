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
  /** When the last part came. */
  at: number;
}

const DATA = /^[A-Za-z0-9+/]*={0,2}$/;

/** The reassembly of one session as the protocol asks of a server. */
export class UdpReassembly {
  line: string | undefined;
  /** The batch of a last part that was held, once its event is whole. */
  released: number | undefined;

  private open: IOpenEvent | undefined;
  /** The last 16 events stored or refused whole: their late parts open nothing. */
  private readonly committed = new Set<string>();
  /** A dropped event with the round that was lost: only a later round starts it afresh. The last 16 are kept. */
  private readonly dropped = new Map<string, number>();

  feed(opts: { part: IUdpPart; batch: number; now?: number }): TPartAnswer {
    const { part, batch, now = 0 } = opts;
    const bytes = UdpReassembly.bytesOf({ part });

    this.released = undefined;

    if (bytes === undefined) {
      return 'ignored';
    }

    const key = UdpReassembly.keyOf(part);

    // The timeout runs from the last part received.
    if (this.open !== undefined && now - this.open.at > 5000) {
      this.drop();
    }

    if (this.committed.has(key)) {
      return 'buffered';
    }

    if (part.round <= (this.dropped.get(key) ?? 0)) {
      return 'lost';
    }

    // A round replaced by a later one is dropped like any other, so its late parts open nothing.
    if (this.open?.id === part.id && part.round > this.open.round) {
      this.drop();
    }

    this.open ??= { ...part, parts: new Map(), held: undefined, at: now };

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
    open.at = now;

    if (open.parts.size === open.of) {
      this.line = Buffer.concat(
        Array.from({ length: open.of }, (_, at) => open.parts.get(at + 1) ?? Buffer.alloc(0)),
      ).toString('utf8');
      UdpReassembly.remember({ in: this.committed, key: UdpReassembly.keyOf(open) });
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
      const key = UdpReassembly.keyOf(this.open);

      UdpReassembly.remember({ in: this.dropped, key });
      this.dropped.set(key, this.open.round);
      this.open = undefined;
    }
  }

  get isOpen(): boolean {
    return this.open !== undefined;
  }

  /** One project must not stand for another: an event is its project and its id. */
  static keyOf(opts: { project: string; id: string }): string {
    return `${opts.project} ${opts.id}`;
  }

  /** Makes room for `key`, so that no more than the 16 latest are kept. */
  private static remember(opts: { in: Set<string> | Map<string, number>; key: string }): void {
    opts.in.delete(opts.key);

    const [oldest] = opts.in.keys();

    if (opts.in.size >= 16 && oldest !== undefined) {
      opts.in.delete(oldest);
    }

    if (opts.in instanceof Set) {
      opts.in.add(opts.key);
    }
  }

  private static bytesOf(opts: { part: IUdpPart }): Buffer | undefined {
    const { index, of, round, seq, data } = opts.part;

    if (
      ![index, of, round, seq].every(Number.isSafeInteger) ||
      round < 1 ||
      of < 2 ||
      of > UdpConstants.MAX_PARTS ||
      index < 1 ||
      index > of ||
      !DATA.test(data)
    ) {
      return undefined;
    }

    const bytes = Buffer.from(data, 'base64');
    const isRightLength =
      index === of
        ? bytes.length >= 1 && bytes.length <= UdpConstants.PART_BYTES
        : bytes.length === UdpConstants.PART_BYTES;

    return isRightLength && bytes.toString('base64') === data ? bytes : undefined;
  }
}

/** A server of the batch protocol: what it counts, and what it says in each ack. */
export class UdpServerModel {
  readonly stored = new Map<number, string>();
  readonly reassembly = new UdpReassembly();

  private base = 0;
  private readonly counted = new Set<number>();
  private readonly flagged = new Set<number>();
  /** What was refused of each part batch: the same is said when it comes again. */
  private readonly refusals = new Map<number, { seq: number; reason: string }[]>();
  /** The last 16 long events that were whole, with why each was refused: said of every later part of it. */
  private readonly outcomes = new Map<string, string | undefined>();

  constructor(private readonly refuses: (seq: number) => string | undefined = () => undefined) {}

  receive(opts: { batch: number; unit: TUdpUnit; now?: number }): TUdpAck | undefined {
    const { batch, unit, now } = opts;

    if (batch > this.base + 64) {
      return undefined;
    }

    const rejected: { seq: number; reason: string }[] = [];
    let isCounted = true;

    if ('part' in unit) {
      const reason = this.outcomes.get(UdpReassembly.keyOf(unit.part));

      if (reason !== undefined) {
        const said = [{ seq: unit.part.seq, reason }];

        this.count({ batch, rejected: said });

        return this.ack({ batch, rejected: said });
      }

      // A number names one content, so a part counted before is answered from what was said then and opens nothing.
      if (batch <= this.base || this.counted.has(batch)) {
        return this.ack({ batch, rejected: this.refusals.get(batch) ?? [] });
      }
    }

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
      const answer = this.reassembly.feed({
        part: unit.part,
        batch,
        ...(now === undefined ? {} : { now }),
      });

      if (answer === 'ignored') {
        return undefined;
      }

      isCounted = answer !== 'held';

      if (answer === 'lost') {
        rejected.push({ seq: unit.part.seq, reason: 'fragment_lost' });
      }

      if (answer === 'complete') {
        const reason = this.refuses(unit.part.seq);

        // Stored and refused share the 16 places; `undefined` is stored.
        this.outcomes.set(UdpReassembly.keyOf(unit.part), reason);

        const [oldest] = this.outcomes.keys();

        if (this.outcomes.size > 16 && oldest !== undefined) {
          this.outcomes.delete(oldest);
        }

        if (reason === undefined) {
          this.stored.set(unit.part.seq, this.reassembly.line ?? '');
        } else {
          rejected.push({ seq: unit.part.seq, reason });
        }

        if (this.reassembly.released !== undefined) {
          this.counted.add(this.reassembly.released);
        }
      }
    }

    if (isCounted) {
      this.count({ batch, rejected });

      if ('part' in unit && rejected.length > 0) {
        this.refusals.set(batch, rejected);
      }
    }

    return this.ack({ batch, rejected });
  }

  private count(opts: { batch: number; rejected: unknown[] }): void {
    this.counted.add(opts.batch);

    if (opts.rejected.length > 0) {
      this.flagged.add(opts.batch);
    }

    while (this.counted.has(this.base + 1)) {
      this.base += 1;
    }

    // Only a number among the last 64 can be asked for again.
    for (const batch of this.refusals.keys()) {
      if (batch <= this.base - 64) {
        this.refusals.delete(batch);
      }
    }
  }

  private ack(opts: { batch: number; rejected: { seq: number; reason: string }[] }): TUdpAck {
    const got = [...this.counted].filter((one) => one > this.base);

    return {
      v: 1,
      status: 200,
      batch: opts.batch,
      base: this.base,
      got,
      flagged: [...this.flagged].filter((one) => one > this.base - 64),
      rejected: opts.rejected,
      retryMs: 0,
    };
  }
}
