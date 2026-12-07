import type { TConstValue } from '../common/types.ts';
import type { PartAnswers } from './constants.ts';

/** One of `PartAnswers`. */
export type TPartAnswer = TConstValue<typeof PartAnswers>;

/** One event a client sent, as the line to store. */
export interface IUdpEntry {
  seq: number;
  line: string;
}

/** An event a server refused, with why: it goes in the `rejected` list of an ack. */
export interface IUdpRejected {
  seq: number;
  reason: string;
}

/** Commits the entries and says which it refused; throws when nothing was committed. */
export type TUdpStore = (opts: { entries: IUdpEntry[] }) => IUdpRejected[];

/** Where a datagram came from: the address in 16 bytes, an IPv4 one in its IPv4-mapped form. */
export interface IUdpSource {
  address: Buffer;
  port: number;
}

/** What names one handshake attempt. */
export interface IUdpHello extends IUdpSource {
  random: Buffer;
  ephemeral: Buffer;
}
