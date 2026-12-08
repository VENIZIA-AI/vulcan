/** A config file as a server runs it: every default filled, `data` absolute. */
export interface IIngestConfig {
  data: string;
  http: { port: number; base: string };
  retention: { use: false } | { use: true; maxAgeDays: number; maxBytes: number };
  quotaBytes: number;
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

/** The answer to a batch: `rejected` with 200, `retryMs` with 429. */
export interface IIngestAnswer {
  status: number;
  rejected?: IIngestRejected[];
  retryMs?: number;
}

/** Whether bytes fit the day of a token: `count` takes them, or `retryMs` says when the next day starts. */
export type TIngestRoom = { isFull: true; retryMs: number } | { isFull: false; count: () => void };
