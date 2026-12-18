import type { IDuration } from '@venizia/vulcan-okf';

/** A config file as a server runs it: every default filled, `data` absolute. */
export interface IIngestConfig {
  data: string;
  http: { port: number; base: string };
  /** `undefined` when no tcp listener is run. */
  tcp?: IIngestTcpConfig;
  /** `undefined` when no udp listener is run. */
  udp?: IIngestUdpConfig;
  retention: { use: false } | { use: true; maxAgeDays: number; maxBytes: number };
  quotaBytes: number;
}

/** The tcp listener of a config file; the paths absolute. */
export interface IIngestTcpConfig {
  host: string;
  port: number;
  certificate: string;
  key: string;
  /** Set: a client shows a certificate this CA signed, and its token. */
  clientCa?: string;
  perSource: number;
}

/** The udp listener of a config file; `key` absolute. */
export interface IIngestUdpConfig {
  /** An IP address: it says which family the socket is of. */
  host: string;
  port: number;
  key: string;
}

/** What a request with a good token may do; `origin` once the token is bound. */
export interface IIngestGrant {
  id: string;
  projects: string[];
  origin?: string;
}

/** A token as the owner lists it: never the token itself. */
export interface IIngestToken extends IIngestGrant {
  created: string;
  revoked?: string;
}

/** What a register answers: the numbers the sender keeps, and those it must move. */
export interface IIngestRegistered {
  taken: number[];
  aliased: { from: string; to: string }[];
}

/** One event of a batch, as the line to store. */
export interface IIngestEntry {
  seq: number;
  line: string;
}

/** An event the server refused for good, with why. */
export interface IIngestRejected {
  seq: number;
  reason: string;
}

/** The answer to a batch: `rejected` with 200, `retry` with 429. */
export interface IIngestAnswer {
  status: number;
  rejected?: IIngestRejected[];
  retry?: IDuration;
}

/** Whether bytes fit the day of a token: `count` takes them, or `retry` says when the next day starts. */
export type TIngestRoom = { isFull: true; retry: IDuration } | { isFull: false; count: () => void };
