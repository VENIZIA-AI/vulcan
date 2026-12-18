import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import {
  ShipRejectReasons,
  TransportLimits,
  UdpConstants,
  UdpPayloadTypes,
} from '../transports/constants.ts';
import type { TUdpUnit } from '../transports/types.ts';
import type { TUdpAck } from '../transports/udp-batches.ts';
import { IngestUdpLimits, PartAnswers } from './constants.ts';
import type { IUdpRefusal, IUdpRejected, TUdpStore } from './types.ts';
import { UdpReassembly } from './udp-reassembly.ts';

/** The longest ack that fits a datagram: its header, tag and payload type take the rest. */
const ACK_BYTES =
  UdpConstants.MAX_DATAGRAM_BYTES -
  UdpConstants.HEADER_BYTES -
  UdpConstants.TAG_BYTES -
  Buffer.from([UdpPayloadTypes.ACK]).length;

/**
 * The batches of one session on the server: which are counted, and what each ack says. A batch is counted, and a long event
 * remembered, only after the store committed it; when the store throws, `receive` throws and nothing of the batch counts.
 */
export class UdpBatchLedger {
  readonly reassembly = new UdpReassembly();

  private readonly store: TUdpStore;
  private base = 0;
  /** The counted numbers above `base`. */
  private readonly counted = new Set<number>();
  private readonly flagged = new Set<number>();
  /** What was refused of each part batch: the same is said when it comes again. */
  private readonly refusals = new Map<number, IUdpRejected[]>();
  /** The last long events that were whole, with why each was refused: said of every later part of it. */
  private readonly outcomes = new Map<string, string | undefined>();
  /** The last long events the store would not take, with the round and what was said of it. */
  private readonly refused = new Map<string, IUdpRefusal & { round: number }>();

  constructor(opts: { store: TUdpStore }) {
    this.store = opts.store;
  }

  /** The ack of one EVENTS payload of the copy `origin`; `undefined` when none is sent. */
  receive(opts: {
    origin: string;
    batch: number;
    unit: TUdpUnit;
    now?: number;
  }): TUdpAck | undefined {
    const { origin, batch, unit } = opts;

    // A fraction would stay among the counted for good, and `NaN` would spoil every ack after it.
    if (
      !Number.isSafeInteger(batch) ||
      batch < 1 ||
      batch > this.base + TransportLimits.WINDOW_MAX
    ) {
      return undefined;
    }

    if ('events' in unit) {
      // More would not fit the ack that refuses them.
      if (unit.events.length > UdpConstants.MAX_BATCH_EVENTS) {
        return undefined;
      }

      const rejected = this.store({
        origin,
        entries: unit.events.map(({ seq, event }) => {
          return { seq, line: JSON.stringify(event) };
        }),
      });

      if (!Array.isArray(rejected)) {
        return UdpBatchLedger.refusal({ ...rejected, batch });
      }

      this.count({ batch, rejected });

      return this.ack({ batch, rejected });
    }

    return this.part(
      opts.now === undefined ? { origin, batch, unit } : { origin, batch, unit, now: opts.now },
    );
  }

  private part(opts: {
    origin: string;
    batch: number;
    unit: Extract<TUdpUnit, { part: unknown }>;
    now?: number;
  }): TUdpAck | undefined {
    const { batch, unit, now } = opts;
    const { seq } = unit.part;
    const reason = this.outcomes.get(UdpReassembly.keyOf(unit.part));

    // Said of every later part of a refused event. It is kept under the number too: once flagged, the client sends that
    // number again until it is told why, also after the event is forgotten.
    if (reason !== undefined) {
      const rejected = [{ seq, reason }];

      this.refusals.set(batch, rejected);
      this.count({ batch, rejected });

      return this.ack({ batch, rejected });
    }

    // A number names one content, so a part counted before is answered from what was said then and opens nothing.
    if (batch <= this.base || this.counted.has(batch)) {
      return this.ack({ batch, rejected: this.refusals.get(batch) ?? [] });
    }

    const refused = this.refused.get(UdpReassembly.keyOf(unit.part));

    // The ack that refused may be lost: the parts it was said of are gone, so nothing else may be said of them.
    if (refused !== undefined && unit.part.round <= refused.round) {
      return UdpBatchLedger.refusal({ ...refused, batch });
    }

    const answer = this.reassembly.feed({
      part: unit.part,
      batch,
      ...(now === undefined ? {} : { now }),
    });

    if (answer === PartAnswers.IGNORED) {
      return undefined;
    }

    if (answer === PartAnswers.HELD) {
      return this.ack({ batch, rejected: [] });
    }

    let rejected: IUdpRejected[] = [];

    if (answer === PartAnswers.LOST) {
      rejected = [{ seq, reason: 'fragment_lost' }];
    }

    if (answer === PartAnswers.COMPLETE) {
      const stored = this.commit({ ...unit.part, origin: opts.origin });

      if (!Array.isArray(stored)) {
        UdpBatchLedger.remember({
          in: this.refused,
          key: UdpReassembly.keyOf(unit.part),
          value: { ...stored, round: unit.part.round },
        });

        return UdpBatchLedger.refusal({ ...stored, batch });
      }

      rejected = stored;
    }

    if (rejected.length > 0) {
      this.refusals.set(batch, rejected);
    }

    this.count({ batch, rejected });

    return this.ack({ batch, rejected });
  }

  /** Stores the whole event; only then is it remembered, and the held last part counted. */
  private commit(opts: {
    origin: string;
    seq: number;
    project: string;
    id: string;
  }): IUdpRejected[] | IUdpRefusal {
    const { released, line = '' } = this.reassembly;
    let isAnswered = false;
    let rejected: IUdpRejected[] | IUdpRefusal = [
      { seq: opts.seq, reason: ShipRejectReasons.BAD_EVENT },
    ];

    try {
      if (UdpBatchLedger.isEvent({ ...opts, line })) {
        rejected = this.store({ origin: opts.origin, entries: [{ seq: opts.seq, line }] });
      }

      isAnswered = true;
    } finally {
      if (!isAnswered) {
        this.reassembly.revoke();
      }
    }

    if (!Array.isArray(rejected)) {
      this.reassembly.forget();

      return rejected;
    }

    this.reassembly.settle();

    // Stored and refused share the places; `undefined` is stored.
    UdpBatchLedger.remember({
      in: this.outcomes,
      key: UdpReassembly.keyOf(opts),
      value: rejected[0]?.reason,
    });

    if (released !== undefined && released > this.base) {
      this.counted.add(released);
    }

    return rejected;
  }

  /** Keeps only the latest of what is said of long events. */
  private static remember<Value>(opts: {
    in: Map<string, Value>;
    key: string;
    value: Value;
  }): void {
    opts.in.delete(opts.key);
    opts.in.set(opts.key, opts.value);

    const [oldest] = opts.in.keys();

    if (opts.in.size > IngestUdpLimits.REMEMBERED && oldest !== undefined) {
      opts.in.delete(oldest);
    }
  }

  /** The ack of a batch nothing was taken of: it counts nothing, and the client reads only why and when. */
  private static refusal(opts: IUdpRefusal & { batch: number }): TUdpAck {
    return {
      v: UdpConstants.VERSION,
      status: opts.status,
      batch: opts.batch,
      base: 0,
      got: [],
      flagged: [],
      rejected: [],
      ...(opts.retry === undefined ? {} : { retry: opts.retry }),
    };
  }

  /** Whether a long line is the event its parts named, which is what is remembered of it. */
  private static isEvent(opts: { line: string; project: string; id: string }): boolean {
    const event: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opts.line);
      },
      orElse: undefined,
    });

    return (
      RecordValue.isRecord(event) && event['project'] === opts.project && event['id'] === opts.id
    );
  }

  private count(opts: { batch: number; rejected: IUdpRejected[] }): void {
    if (opts.batch > this.base) {
      this.counted.add(opts.batch);
    }

    if (opts.rejected.length > 0) {
      this.flagged.add(opts.batch);
    }

    while (this.counted.delete(this.base + 1)) {
      this.base += 1;
    }

    // Only a number among the last of a window can be asked for again.
    const floor = this.base - TransportLimits.WINDOW_MAX;

    for (const batch of this.flagged) {
      if (batch <= floor) {
        this.flagged.delete(batch);
        this.refusals.delete(batch);
      }
    }
  }

  /**
   * An ack that is too long speaks of fewer numbers, from the highest down: a number it counted without its flag would pass
   * for stored at the client.
   */
  private ack(opts: { batch: number; rejected: IUdpRejected[] }): TUdpAck {
    let top = Math.max(this.base, ...this.counted, ...this.flagged);
    // Below this there is no number left to leave out.
    const floor = Math.max(0, this.base - TransportLimits.WINDOW_MAX);

    for (;;) {
      const ack = {
        v: UdpConstants.VERSION,
        status: 200,
        batch: opts.batch,
        base: Math.min(this.base, top),
        got: [...this.counted].filter((one) => {
          return one <= top;
        }),
        flagged: [...this.flagged].filter((one) => {
          return one <= top;
        }),
        rejected: opts.rejected,
      };

      if (top <= floor || Buffer.byteLength(JSON.stringify(ack)) <= ACK_BYTES) {
        return ack;
      }

      top -= 1;
    }
  }
}
