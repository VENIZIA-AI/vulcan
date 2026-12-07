import { z } from 'zod';
import { ShipRejectReasons, UdpConstants } from './constants.ts';
import type { IUdpPart, TShipRejectReason, TUdpUnit } from './types.ts';

const CountSchema = z.number().int().min(0);

/** The ACK payload. A refusal carries the status and the batch only. */
export const UdpAckSchema = z.object({
  v: z.literal(UdpConstants.VERSION),
  status: z.number().int(),
  batch: CountSchema,
  base: CountSchema.default(0),
  got: z.array(CountSchema).default([]),
  flagged: z.array(CountSchema).default([]),
  rejected: z.array(z.object({ seq: CountSchema, reason: z.string() })).default([]),
  retryMs: CountSchema.default(0),
});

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

  constructor(private readonly opts: { units: TUdpUnit[]; first: number; window: number }) {
    this.units = [...opts.units];
  }

  get isDone(): boolean {
    return this.counted.size === this.units.length;
  }

  /** The first number a later send over the same session may use. */
  get next(): number {
    return this.opts.first + this.units.length;
  }

  /** The events the server refused for good, by `seq`. */
  get rejected(): ReadonlyMap<number, TShipRejectReason> {
    return this.refused;
  }

  unitOf(opts: { batch: number }): TUdpUnit | undefined {
    return this.units[opts.batch - this.opts.first];
  }

  /** The numbers handed out and not yet counted: what a timer sends again. */
  pending(): number[] {
    return Array.from({ length: this.issued }, (_, index) => index)
      .filter((index) => !this.counted.has(index))
      .map((index) => this.opts.first + index);
  }

  /**
   * The numbers that may now be sent for the first time. The window is a span from the lowest number not counted, not a
   * count of those on the way, so that number is always among the 64 an ack still speaks of. One long event goes at a time.
   */
  due(): number[] {
    const lowest = this.lowestUncounted();
    const out: number[] = [];

    while (this.issued < this.units.length && this.issued < lowest + this.opts.window) {
      const unit = this.units[this.issued];

      if (unit !== undefined && 'part' in unit && this.isAnotherEventOpen({ seq: unit.part.seq })) {
        break;
      }

      out.push(this.opts.first + this.issued);
      this.issued += 1;
    }

    return out;
  }

  /**
   * Takes one ack of status 200. `resend` are batches the server refused something of whose list never arrived; `lost` the
   * long events it dropped a part of, to be given to `again`. An ack for a number not sent here changes nothing.
   */
  apply(opts: { ack: TUdpAck }): { resend: number[]; lost: number[] } {
    const { ack } = opts;
    const at = ack.batch - this.opts.first;

    if (ack.status !== 200 || at < 0 || at >= this.issued) {
      return { resend: [], lost: [] };
    }

    const got = new Set(ack.got);
    const flagged = new Set(ack.flagged);
    const resend: number[] = [];
    const lost = new Set<number>();

    for (let index = 0; index < this.issued; index++) {
      const batch = this.opts.first + index;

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

      let isLost = false;

      for (const one of ack.rejected) {
        if (!this.carries({ index, seq: one.seq })) {
          continue;
        }

        if (one.reason === ShipRejectReasons.FRAGMENT_LOST) {
          isLost = true;

          // Not news from an earlier round, nor once the event is whole.
          if (this.isCurrent({ index }) && !this.whole.has(one.seq)) {
            lost.add(one.seq);
          }
        } else {
          this.refused.set(
            one.seq,
            ShipRejectReasons.isValid(one.reason) ? one.reason : ShipRejectReasons.BAD_EVENT,
          );
        }
      }

      if (isLost) {
        this.counted.add(index);
      } else {
        this.count({ index });
      }
    }

    return { resend, lost: [...lost] };
  }

  /**
   * Sends every part of a lost event again, as the next round and under new numbers. The old numbers stay until the server
   * answers them: a number it never counts would stop its `base`, and it drops what is more than 64 above that.
   */
  again(opts: { seq: number }): void {
    const round = (this.rounds.get(opts.seq) ?? 1) + 1;
    const parts = new Map<number, IUdpPart>();

    for (const unit of this.units) {
      if ('part' in unit && unit.part.seq === opts.seq) {
        parts.set(unit.part.index, { ...unit.part, round });
      }
    }

    const fresh = [...parts.values()]
      .toSorted((a, b) => a.index - b.index)
      .map((part) => ({ part }));
    // Parts of the old round that never had a number are dropped.
    const later = this.units
      .slice(this.issued)
      .filter((unit) => !('part' in unit && unit.part.seq === opts.seq));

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
    return this.units
      .slice(0, this.issued)
      .some(
        (unit, index) => 'part' in unit && unit.part.seq !== opts.seq && !this.counted.has(index),
      );
  }

  private carries(opts: { index: number; seq: number }): boolean {
    const unit = this.units[opts.index];

    if (unit === undefined) {
      return false;
    }

    return 'part' in unit
      ? unit.part.seq === opts.seq
      : unit.events.some((one) => one.seq === opts.seq);
  }
}
