/** The bounds and names of an ingest server. */
export class IngestConstants {
  /** The database in the data folder: not the name a project's event database has. */
  static readonly FILE = 'ingest.db';
  /** The largest number a flow can have. */
  static readonly NUMBER_MAX = 999_999_999;
  static readonly TOKEN_BYTES = 32;
  static readonly TOKEN_ID_BYTES = 6;
  static readonly PROJECT_KEY = /^[A-Z0-9]{2,8}$/;
  /** The id of an event, as the database takes it. */
  static readonly EVENT_ID = /^[A-Za-z0-9-]{8,64}$/;
  /** A time of a line is at most this long after the server got it: the fold orders by it. */
  static readonly LATEST_MS = 5 * 60 * 1000;
  /** Bytes of lines one token may send in one UTC day. */
  static readonly QUOTA_BYTES = 256 * 1024 * 1024;
}

/** What a server answers a batch, as the status of the contract. */
export class IngestStatuses {
  static readonly OK = 200;
  /** The token is bound to another database copy. */
  static readonly FORBIDDEN = 403;
  /** The batch names a number the sender was moved from: it registers, renames and sends again. */
  static readonly CONFLICT = 409;
  /** The token sent its share of the day. */
  static readonly SLOW_DOWN = 429;
}
