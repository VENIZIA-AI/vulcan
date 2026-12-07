import { BatchAck } from './batch-ack.ts';
import { ShipStatuses, UdpConstants, UdpPayloadTypes } from './constants.ts';
import type { IShipRow, IShipSender, TShipDeadReason, TShipOutcome } from './types.ts';
import { UdpBatches } from './udp-batches.ts';
import { UdpLink } from './udp-link.ts';
import type { IUdpLinkOptions, TUdpTimers } from './udp-link.ts';
import { UdpPacker } from './udp-packer.ts';
import { UdpWire } from './udp-wire.ts';

export interface IUdpSenderOptions extends Omit<IUdpLinkOptions, 'timers'> {
  origin: string;
  window: number;
  rotate: { ms: number; packets: number };
  timers?: TUdpTimers;
}

/** What one send has learned so far, over every session it took. */
interface IUdpProgress {
  refused: Map<number, TShipDeadReason>;
  /** How often the server dropped each long event. */
  losses: Map<number, number>;
}

/**
 * Sends a batch over udp. The session is kept between sends, so a backlog does not pay a handshake for each batch; it is
 * replaced when its time or its packets are up, or when the server stops answering. What a session left unanswered goes
 * again under the next one, and the server's deduplication takes the repeats.
 */
export class UdpSender implements IShipSender {
  private link: UdpLink | undefined;
  private pinFailures = 0;
  private readonly timers: TUdpTimers;

  constructor(private readonly opts: IUdpSenderOptions) {
    this.timers = opts.timers ?? UdpConstants.TIMERS;
  }

  async send(opts: { rows: IShipRow[] }): Promise<TShipOutcome> {
    const batch = BatchAck.of(opts);
    const { dead } = UdpPacker.pack({ rows: opts.rows, origin: this.opts.origin });
    const progress: IUdpProgress = { refused: new Map(), losses: new Map() };
    const unsendable = new Set(dead.map((one) => one.row.seq));
    let left = opts.rows.filter((row) => !unsendable.has(row.seq));
    let barren = 0;

    while (left.length > 0) {
      const opened = await this.session();

      if ('outcome' in opened) {
        return opened.outcome;
      }

      const drained = await this.drain({ link: opened.link, rows: left, progress });

      if ('outcome' in drained) {
        this.close();

        return drained.outcome;
      }

      // Only what the cursor rule passes, or what was refused, is done with; the rest goes again.
      const after = left.filter(
        (row) => row.seq > drained.ackedSeq && !progress.refused.has(row.seq),
      );

      if (after.length > 0) {
        this.close();
        barren = after.length < left.length ? 0 : barren + 1;

        // A session kept from before may be one the server has forgotten, so one new one is tried.
        if (barren > 1) {
          return { status: ShipStatuses.RETRY, error: 'the server stopped answering' };
        }
      }

      left = after;
    }

    return BatchAck.sent({
      batch: { ...batch, dead },
      refused: [...progress.refused].map(([seq, reason]) => ({ seq, reason })),
    });
  }

  close(): void {
    this.link?.close();
    this.link = undefined;
  }

  private isDue(opts: { link: UdpLink }): boolean {
    const { rotate } = this.opts;

    return Date.now() - opts.link.born >= rotate.ms || opts.link.sealed >= rotate.packets;
  }

  private async session(): Promise<{ link: UdpLink } | { outcome: TShipOutcome }> {
    if (this.link !== undefined && !this.isDue({ link: this.link })) {
      return { link: this.link };
    }

    this.close();

    const opened = await UdpLink.open({ ...this.opts, timers: this.timers });

    if ('link' in opened) {
      this.link = opened.link;
      this.pinFailures = 0;

      return opened;
    }

    this.pinFailures = opened.isBadReply ? this.pinFailures + 1 : 0;

    // Never a halt: whoever is on the path can cause this, and a halt would hand them the transport.
    return this.pinFailures >= UdpConstants.PIN_FAILURES &&
      opened.outcome.status === ShipStatuses.RETRY
      ? {
          outcome: {
            ...opened.outcome,
            notice:
              'replies did not verify against the pinned key: the server key changed, or someone on the path is interfering',
          },
        }
      : opened;
  }

  /** Sends the rows over one session until all are counted, or the session is to be left. */
  private async drain(opts: {
    link: UdpLink;
    rows: IShipRow[];
    progress: IUdpProgress;
  }): Promise<{ ackedSeq: number } | { outcome: TShipOutcome }> {
    const { link, progress } = opts;
    const { origin, window } = this.opts;
    const { units } = UdpPacker.pack({ rows: opts.rows, origin });
    const batches = new UdpBatches({ units, first: link.nextBatch, window });

    const transmit = (numbers: number[]): void => {
      for (const batch of numbers) {
        const unit = batches.unitOf({ batch });

        if (unit !== undefined) {
          const body = UdpPacker.body({ unit, origin, batch });

          link.send({ plaintext: UdpWire.plaintext({ type: UdpPayloadTypes.EVENTS, body }) });
        }
      }
    };

    let missed = 0;
    let wait = this.timers.retransmitMs;
    let counted = 0;
    let movedAt = Date.now();

    transmit(batches.due());

    while (!batches.isDone && !this.isDue({ link }) && Date.now() - movedAt < this.timers.stallMs) {
      const answer = await link.receive({ ms: wait * (1 + Math.random() / 4) });

      if (answer === undefined) {
        missed += 1;

        if (missed >= this.timers.missed) {
          break;
        }

        wait = Math.min(this.timers.retransmitCapMs, wait * 2);
        transmit(batches.pending());
        continue;
      }

      if ('outcome' in answer) {
        return answer;
      }

      const { ack } = answer;

      if (ack.status !== 200) {
        // A refusal of an earlier send of this session is not one of this one.
        if (batches.unitOf({ batch: ack.batch }) === undefined) {
          continue;
        }

        return {
          outcome: BatchAck.refused({
            status: ack.status,
            said: `status ${ack.status}`,
            ...(ack.retryMs > 0 ? { retryMs: BatchAck.clampWait({ ms: ack.retryMs }) } : {}),
          }),
        };
      }

      missed = 0;
      wait = this.timers.retransmitMs;

      const { resend, lost } = batches.apply({ ack });

      for (const seq of lost) {
        const times = (progress.losses.get(seq) ?? 0) + 1;

        progress.losses.set(seq, times);

        if (times >= UdpConstants.LOST_ROUNDS) {
          batches.abandon({ seq });
        } else {
          // The next round is queued; a dropped event waits like a failed request before it goes.
          await Bun.sleep(this.timers.retransmitMs * 2 ** (times - 1));
        }
      }

      if (batches.countedTotal > counted) {
        counted = batches.countedTotal;
        movedAt = Date.now();
      }

      transmit([...resend, ...batches.due()]);
    }

    link.nextBatch = batches.next;

    for (const [seq, reason] of batches.rejected) {
      progress.refused.set(seq, reason);
    }

    return { ackedSeq: batches.ackedSeq };
  }
}
