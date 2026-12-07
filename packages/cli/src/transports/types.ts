import type { TConstValue } from '../common/index.ts';
import type {
  ShipDeadReasons,
  ShipRejectReasons,
  ShipStatuses,
  ShipWriteResults,
  TransportLevels,
  TransportTypes,
  UdpCurves,
  UdpSealRefusals,
  UdpFamilies,
} from './constants.ts';

export type TTransportType = TConstValue<typeof TransportTypes>;
export type TUdpFamily = TConstValue<typeof UdpFamilies>;
export type TUdpCurve = TConstValue<typeof UdpCurves>;
export type TUdpSealRefusal = TConstValue<typeof UdpSealRefusals>;

/** a-z, 0-9 and '-', 1 to 24 characters, starting with a letter; unique in the list. Checked in the config schema, not in SQL. */
export type TTransportName = string;

/** How loud a finding about the transports is: it fails the doctor, warns, or is a note. */
export type TTransportLevel = TConstValue<typeof TransportLevels>;

export interface ITransportProblem {
  level: TTransportLevel;
  name: string;
  message: string;
}

export type TShipWriteResult = TConstValue<typeof ShipWriteResults>;

export type TShipDeadReason = TConstValue<typeof ShipDeadReasons>;

/** One event of the outbox as a shipper reads it: its `seq` in this database and its line as stored. */
export interface IShipRow {
  seq: number;
  line: string;
}

/** An event a destination refused for good. */
export interface IShipDead {
  row: IShipRow;
  reason: TShipDeadReason;
}

/** What one try to send a batch came to (see `ShipStatuses`). */
export type TShipOutcome =
  | {
      status: typeof ShipStatuses.SENT;
      ackedSeq: number;
      dead: IShipDead[];
      /** A trouble worth one `needs-owner` line although the batch went through; `noticeKey` keeps it to one for good. */
      notice?: string;
      noticeKey?: string;
    }
  | { status: typeof ShipStatuses.RETRY; error: string; notice?: string; retryMs?: number }
  | { status: typeof ShipStatuses.SPLIT; error: string; reason: TShipDeadReason }
  | { status: typeof ShipStatuses.HALT; error: string };

/** The one thing a transport type does: take a batch, in the order of `seq`, and say what came of it. It never throws. */
export interface IShipSender {
  send(opts: { rows: IShipRow[] }): Promise<TShipOutcome>;
}

export type TShipRejectReason = TConstValue<typeof ShipRejectReasons>;

/** One slice of a long event on udp; `data` is the base64 of bytes `(index - 1) * 704` onwards of its UTF-8 line. */
export interface IUdpPart {
  seq: number;
  project: string;
  id: string;
  /** From 1 to `of`. */
  index: number;
  of: number;
  /** The attempt at sending the whole event, from 1: all parts of a lost one go again under the next. */
  round: number;
  data: string;
}

/** What one udp batch carries. */
export type TUdpUnit = { events: { seq: number; event: unknown }[] } | { part: IUdpPart };
