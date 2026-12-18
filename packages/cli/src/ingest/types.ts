import type { IDuration } from '@venizia/vulcan-okf';
import type { TConstValue } from '../common/types.ts';
import type { PartAnswers } from './constants.ts';
import type { UdpBatchLedger } from './udp-ledger.ts';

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

/** A store that took nothing: the status its ack says, such as 409 or 429, and when to try again. */
export interface IUdpRefusal {
  status: number;
  retry?: IDuration;
}

/**
 * All or nothing, as one transaction: every entry it does not refuse is committed and the refused ones are returned; or a
 * refusal of the batch, or a throw, and none is. `origin` is the copy of the sender. It is synchronous, so nothing comes
 * between the commit and what is counted after it.
 */
export type TUdpStore = (opts: {
  origin: string;
  entries: IUdpEntry[];
}) => IUdpRejected[] | IUdpRefusal;

/** Where a datagram came from: the address in 16 bytes, an IPv4 one in its IPv4-mapped form. */
export interface IUdpSource {
  address: Buffer;
  port: number;
}

/** What an AUTH with a good token gives its session: who it is, and where its events go. */
export interface IUdpGrant {
  tokenId: string;
  store: TUdpStore;
}

/** What an authenticated session holds besides its keys. */
export interface IUdpActive {
  tokenId: string;
  ledger: UdpBatchLedger;
}

/** What names one handshake attempt. */
export interface IUdpHello extends IUdpSource {
  random: Buffer;
  ephemeral: Buffer;
}
