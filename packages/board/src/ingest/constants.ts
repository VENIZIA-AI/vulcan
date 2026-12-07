/** The bounds and names of an ingest server. */
export class IngestConstants {
  /** The database in the data folder: not the name a project's event database has. */
  static readonly FILE = 'ingest.db';
  /** The largest number a flow can have. */
  static readonly NUMBER_MAX = 999_999_999;
  static readonly TOKEN_BYTES = 32;
  static readonly TOKEN_ID_BYTES = 6;
  static readonly PROJECT_KEY = /^[A-Z0-9]{2,8}$/;
}
