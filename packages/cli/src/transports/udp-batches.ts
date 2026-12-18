import assert from 'node:assert/strict';
import { z } from 'zod';
import { DurationUnits } from '@venizia/vulcan-okf';
import { QuantitySchemas } from '../config/common/schema.ts';
import { ShipRejectReasons, TransportLimits, UdpConstants } from './constants.ts';
import type { IUdpPart, TShipRejectReason, TUdpUnit } from './types.ts';

const CountSchema = z.number().int().min(0);

/**
 * The ACK payload. A refusal of the token or of the version names no batch, and a 426 comes in the version of the server.
 */
export const UdpAckSchema = z
  .object({
    v: CountSchema,
    status: z.number().int(),
    batch: CountSchema.default(0),
    base: CountSchema.default(0),
    got: z.array(CountSchema).default([]),
    flagged: z.array(CountSchema).default([]),
    rejected: z.array(z.object({ seq: CountSchema, reason: z.string() })).default([]),
    retry: QuantitySchemas.duration({
      min: { value: 0, unit: DurationUnits.MILLISECOND },
      example: "{ value: 30, unit: 'second' }",
    }).optional(),
  })
  .refine((ack) => {
    return ack.v === UdpConstants.VERSION || ack.status === 426;
  });

/** An ACK payload as `UdpAckSchema` reads it. */
export type TUdpAck = z.output<typeof UdpAckSchema>;

/**
 * The batch numbers of one send over one session. The unit at position `n` has the number `first + n` for good: a change of
 * content takes a new number. A batch counts once the server names it in `base` or `got` and, if it refused any of it, said
 * which: until then the cursor must not pass it.
 */
export class UdpBatches {
  private readonly units: TUdpUnit[];
  private readonly counted = new Set<number>();
  private readonly refused = new Map<number, TShipRejectReason>();
  /** The round each long event that was sent again is in. */
  private readonly rounds = new Map<number, number>();
  /** The long events whose last part the server counted in the round they are in: it holds them whole. */
  private readonly whole = new Set<number>();
  /** How many numbers have been handed out. */
  private issued = 0;

  private readonly first: number;
  private readonly window: number;

  /** Number 0 is the ack of the token, and a window past 64 would leave a refused batch outside what `flagged` covers. */
  constructor(opts: { units: TUdpUnit[]; first: number; window: number }) {
    assert(opts.first >= 1, 'batch number 0 is the ack of the token');
    assert(
      opts.window >= 1 && opts.window <= TransportLimits.WINDOW_MAX,
      'a window is 1 to 64 batches',
    );

    this.units = [...opts.units];
    this.first = opts.first;
    this.window = opts.window;
  }

  /**
   * The highest `seq` the cursor may reach: every event up to it is stored or in `rejected`. A counted part says nothing of
   * its event, so a long event holds the cursor until it is whole with every batch of it counted, or refused.
   */
  get ackedSeq(): number {
    const open = new Set(
      this.units.flatMap((unit, index) => {
        return 'part' in unit && !this.counted.has(index) ? [unit.part.seq] : [];
      }),
    );
    let acked = 0;

    const indexedUnits = this.units.entries();

    for (const [index, unit] of indexedUnits) {
      if (!this.counted.has(index)) {
        break;
      }

      if (!('part' in unit)) {
        acked = Math.max(
          acked,
          ...unit.events.map((one) => {
            return one.seq;
          }),
        );
        continue;
      }

      const { seq } = unit.part;

      if (!this.refused.has(seq) && (!this.whole.has(seq) || open.has(seq))) {
        break;
      }

      acked = Math.max(acked, seq);
    }

    return acked;
  }

  get isDone(): boolean {
    return this.counted.size === this.units.length;
  }

  get countedTotal(): number {
    return this.counted.size;
  }

  /** Gives a long event up: no part of it goes out for the first time again. */
  abandon(opts: { seq: number }): void {
    const later = this.units.slice(this.issued).filter((unit) => {
      return !('part' in unit && unit.part.seq === opts.seq);
    });

    this.refused.set(opts.seq, ShipRejectReasons.FRAGMENT_LOST);
    this.units.splice(this.issued, this.units.length - this.issued, ...later);
  }

  /** The first number a later send over the same session may use; read it once `isDone`, a new round takes more. */
  get next(): number {
    return this.first + this.units.length;
  }

  /** The events the server refused for good, by `seq`. */
  get rejected(): ReadonlyMap<number, TShipRejectReason> {
    return this.refused;
  }

  unitOf(opts: { batch: number }): TUdpUnit | undefined {
    return this.units[opts.batch - this.first];
  }

  /** The numbers handed out and not yet counted: what a timer sends again. */
  pending(): number[] {
    return Array.from({ length: this.issued }, (_, index) => {
      return index;
    })
      .filter((index) => {
        return !this.counted.has(index);
      })
      .map((index) => {
        return this.first + index;
      });
  }

  /**
   * The numbers that may now be sent for the first time. The window is a span from the lowest number not counted, not a
   * count of those on the way, so that number is always among the 64 an ack still speaks of. One long event goes at a time.
   */
  due(): number[] {
    const lowest = this.lowestUncounted();
    const out: number[] = [];

    while (this.issued < this.units.length && this.issued < lowest + this.window) {
      const unit = this.units[this.issued];

      if (unit !== undefined && 'part' in unit && this.isAnotherEventOpen({ seq: unit.part.seq })) {
        break;
      }

      out.push(this.first + this.issued);
      this.issued += 1;
    }

    return out;
  }

  /**
   * Takes one ack of status 200. `resend` are batches the server refused something of whose list never arrived; `lost` the
   * long events it dropped a part of, whose next round is queued here. An ack for a number not sent here changes nothing.
   */
  apply(opts: { ack: TUdpAck }): { resend: number[]; lost: number[] } {
    const { ack } = opts;
    const at = ack.batch - this.first;

    if (ack.status !== 200 || at < 0 || at >= this.issued) {
      return { resend: [], lost: [] };
    }

    const got = new Set(ack.got);
    const flagged = new Set(ack.flagged);
    const resend: number[] = [];
    const lost = new Set<number>();

    for (let index = 0; index < this.issued; index++) {
      const batch = this.first + index;

      if (this.counted.has(index) || (batch > ack.base && !got.has(batch))) {
        continue;
      }

      if (batch !== ack.batch) {
        if (flagged.has(batch)) {
          resend.push(batch);
        } else {
          this.count({ index });
        }

        continue;
      }

      const said = ack.rejected.filter((one) => {
        return this.carries({ index, seq: one.seq });
      });
      let isLost = false;

      // Counted only with the list: without it the refusal would be lost.
      if (flagged.has(batch) && said.length === 0) {
        resend.push(batch);
        continue;
      }

      for (const one of said) {
        const isFragment = one.reason === ShipRejectReasons.FRAGMENT_LOST;
        const unit = this.units[index];

        const isPart = isFragment && unit !== undefined && 'part' in unit;

        if (isPart) {
          isLost = true;
        }

        // Not news from an earlier round, nor once the event is whole.
        if (isPart && this.isCurrent({ index }) && !this.whole.has(one.seq)) {
          lost.add(one.seq);
        }

        if (!isPart) {
          // A whole event cannot be dropped in pieces, so that reason there is one this client does not know.
          this.refused.set(
            one.seq,
            !isFragment && ShipRejectReasons.isValid(one.reason)
              ? one.reason
              : ShipRejectReasons.BAD_EVENT,
          );
        }
      }

      if (isLost) {
        this.counted.add(index);
      } else {
        this.count({ index });
      }
    }

    for (const seq of lost) {
      this.again({ seq });
    }

    return { resend, lost: [...lost] };
  }

  /**
   * Sends every part of a lost event again, as the next round and under new numbers. The old numbers stay until the server
   * answers them: a number it never counts would stop its `base`, and it drops what is more than 64 above that.
   */
  private again(opts: { seq: number }): void {
    const round = (this.rounds.get(opts.seq) ?? 1) + 1;
    const parts = new Map<number, IUdpPart>();

    for (const unit of this.units) {
      if ('part' in unit && unit.part.seq === opts.seq) {
        parts.set(unit.part.index, { ...unit.part, round });
      }
    }

    const fresh = [...parts.values()]
      .toSorted((a, b) => {
        return a.index - b.index;
      })
      .map((part) => {
        return { part };
      });
    // Parts of the old round that never had a number are dropped.
    const later = this.units.slice(this.issued).filter((unit) => {
      return !('part' in unit && unit.part.seq === opts.seq);
    });

    this.rounds.set(opts.seq, round);
    this.units.splice(this.issued, this.units.length - this.issued, ...fresh, ...later);
  }

  private count(opts: { index: number }): void {
    const unit = this.units[opts.index];

    this.counted.add(opts.index);

    if (
      unit !== undefined &&
      'part' in unit &&
      unit.part.index === unit.part.of &&
      this.isCurrent(opts)
    ) {
      this.whole.add(unit.part.seq);
    }
  }

  /** Whether the unit is no part, or a part of the round its event is in. */
  private isCurrent(opts: { index: number }): boolean {
    const unit = this.units[opts.index];

    return (
      unit === undefined ||
      !('part' in unit) ||
      unit.part.round === (this.rounds.get(unit.part.seq) ?? 1)
    );
  }

  private lowestUncounted(): number {
    let index = 0;

    while (this.counted.has(index)) {
      index += 1;
    }

    return index;
  }

  private isAnotherEventOpen(opts: { seq: number }): boolean {
    return this.units.slice(0, this.issued).some((unit, index) => {
      return 'part' in unit && unit.part.seq !== opts.seq && !this.counted.has(index);
    });
  }

  private carries(opts: { index: number; seq: number }): boolean {
    const unit = this.units[opts.index];

    if (unit === undefined) {
      return false;
    }

    return 'part' in unit
      ? unit.part.seq === opts.seq
      : unit.events.some((one) => {
          return one.seq === opts.seq;
        });
  }
}
