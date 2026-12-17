import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { ShipDeadReasons, UdpConstants, UdpPayloadTypes } from './constants.ts';
import type { IShipDead, IShipRow, IUdpPart, TUdpUnit } from './types.ts';
import { UdpWire } from './udp-wire.ts';

/** One row of a batch, read: its line as an object, or `undefined` when it is none. */
interface IUdpRow {
  row: IShipRow;
  event: Record<string, unknown> | undefined;
}

/**
 * Cuts the rows of a send into what each datagram carries: up to six whole events, or one part of an event too long for a
 * datagram. A unit keeps its content for as long as it has its batch number.
 */
export class UdpPacker {
  static pack(opts: { rows: IShipRow[]; origin: string }): {
    units: TUdpUnit[];
    dead: IShipDead[];
  } {
    const units: TUdpUnit[] = [];
    const dead: IShipDead[] = [];
    let whole: { seq: number; event: unknown }[] = [];

    const close = (): void => {
      if (whole.length > 0) {
        units.push({ events: whole });
        whole = [];
      }
    };

    const fits = (events: { seq: number; event: unknown }[]): boolean => {
      return UdpPacker.fits({ unit: { events }, origin: opts.origin });
    };

    const readRows = opts.rows.map((one) => {
      return UdpPacker.read({ row: one });
    });

    for (const { row, event } of readRows) {
      // The same rules for a short event as for a long one, so the length does not decide whether it can go.
      if (event === undefined || !UdpPacker.isNamed({ event })) {
        dead.push({ row, reason: ShipDeadReasons.BAD_EVENT });
        continue;
      }

      const one = { seq: row.seq, event };

      if (whole.length < UdpConstants.MAX_BATCH_EVENTS && fits([...whole, one])) {
        whole.push(one);
        continue;
      }

      close();

      if (fits([one])) {
        whole.push(one);
        continue;
      }

      const parts = UdpPacker.parts({ row, event });

      if (typeof parts === 'string') {
        dead.push({ row, reason: parts });
      } else {
        units.push(
          ...parts.map((part) => {
            return { part };
          }),
        );
      }
    }

    close();

    return { units, dead };
  }

  private static isNamed(opts: { event: Record<string, unknown> }): boolean {
    const { project, id } = opts.event;

    return (
      typeof project === 'string' &&
      typeof id === 'string' &&
      UdpConstants.PART_PROJECT.test(project) &&
      UdpConstants.PART_ID.test(id)
    );
  }

  /** The body of the EVENTS payload of a unit under its batch number. */
  static body(opts: { unit: TUdpUnit; origin: string; batch: number }): Record<string, unknown> {
    return { v: UdpConstants.VERSION, origin: opts.origin, batch: opts.batch, ...opts.unit };
  }

  private static fits(opts: { unit: TUdpUnit; origin: string }): boolean {
    // Measured with the longest number there is, so the number given later never makes it too long.
    const body = UdpPacker.body({ ...opts, batch: Number.MAX_SAFE_INTEGER });

    return UdpWire.fits({
      plaintext: UdpWire.plaintext({ type: UdpPayloadTypes.EVENTS, body }),
    });
  }

  /** The parts of one long line, or why it cannot go. */
  private static parts(opts: {
    row: IShipRow;
    event: Record<string, unknown>;
  }): IUdpPart[] | typeof ShipDeadReasons.TOO_BIG {
    // `pack` took only events whose project and id are strings that fit.
    const project = String(opts.event['project']);
    const id = String(opts.event['id']);

    // The bytes a whole event would go as: they did not fit a datagram, so there are two parts at least.
    const line = Buffer.from(JSON.stringify(opts.event), 'utf8');
    const of = Math.ceil(line.length / UdpConstants.PART_BYTES);

    if (of > UdpConstants.MAX_PARTS) {
      return ShipDeadReasons.TOO_BIG;
    }

    return Array.from({ length: of }, (_, at) => {
      return {
        seq: opts.row.seq,
        project,
        id,
        index: at + 1,
        of,
        round: 1,
        data: line
          .subarray(at * UdpConstants.PART_BYTES, (at + 1) * UdpConstants.PART_BYTES)
          .toString('base64'),
      };
    });
  }

  private static read(opts: { row: IShipRow }): IUdpRow {
    const parsed: unknown = Fallback.of({
      read: () => {
        return JSON.parse(opts.row.line);
      },
      orElse: undefined,
    });

    return { row: opts.row, event: RecordValue.isRecord(parsed) ? parsed : undefined };
  }
}
