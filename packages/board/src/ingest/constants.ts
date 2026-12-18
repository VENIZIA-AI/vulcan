import { ConstClass, type TConstValue } from '@venizia/ignis-helpers/common';
import { DurationUnits } from '@venizia/vulcan-okf';
import type { IDuration } from '@venizia/vulcan-okf';

/** The bounds and names of an ingest server. */
export class IngestConstants {
  /** The protocol version a server speaks. */
  static readonly VERSION = 1;
  /** The temporary id of a flow of `project`. */
  static readonly TEMP_ID = /^VULZ-([A-Z0-9]{2,8})-T[A-Z2-7]{8}$/;
  /** How long a server keeps a line, and how much it keeps, unless its config says otherwise. */
  static readonly RETENTION_DAYS = 90;
  static readonly RETENTION_BYTES = 2 * 1024 * 1024 * 1024;
  /** How often a running server removes what is past its limits. */
  static readonly SWEEP_MS = 60 * 60 * 1000;
  /** The largest body the listener reads at all: above the limit of a batch, so a token is judged before a size. */
  static readonly MAX_BODY_BYTES = 2 * 1024 * 1024;
  /** The request bodies read at once, each at most 1 MiB, and how many of them one token may hold. */
  static readonly MAX_READING = 64;
  static readonly MAX_READING_PER_TOKEN = 8;
  /** A body that has not arrived by then is given up. */
  static readonly BODY_MS = 15_000;
  /** The seconds a connection may send nothing before it is closed. */
  static readonly IDLE_S = 10;
  /** A stop that has not finished by then ends the process: above `STOP_MS`, which cuts the requests still open. */
  static readonly FORCED_EXIT_MS = 10_000;
  /** How long a stop waits for the requests in flight. */
  static readonly STOP_MS = 5000;
  static readonly MAX_PORT = 65_535;
  /** The connections of a tcp listener in all, and of one address unless the config says otherwise. */
  static readonly TCP_CONNECTIONS = 256;
  static readonly TCP_PER_SOURCE = 8;
  static readonly TCP_HANDSHAKE_MS = 5000;
  /** The time the token has after the handshake, and the longest a connection lives: a client waits 120 s at most. */
  static readonly TCP_AUTH_MS = 5000;
  static readonly TCP_LIFE_MS = 150_000;
  /** How long a refused connection stays for its client to read why, before it is cut. */
  static readonly TCP_LINGER_MS = 1000;
  /** The longest certificate, CA or key file that is read. */
  static readonly MAX_TLS_FILE_BYTES = 1_048_576;
  static readonly MAX_CONFIG_BYTES = 65_536;
  /** The positions retention reads before it lets other work run. */
  static readonly RETENTION_RANGE = 5000;
  /** The database in the data folder: not the name a project's event database has. */
  static readonly FILE = 'ingest.db';
  static readonly TOKEN_BYTES = 32;
  static readonly TOKEN_ID_BYTES = 6;
  /** The id of an event, as the database takes it. */
  static readonly EVENT_ID = /^[A-Za-z0-9-]{8,64}$/;
  /** A time of a line is at most this long after the server got it: the fold orders by it. */
  static readonly LATEST_MS = 5 * 60 * 1000;
  /** Bytes of lines and of flow calls one token may send in one UTC day. */
  static readonly QUOTA_BYTES = 256 * 1024 * 1024;
  /** When to ask again for a udp session of a server that holds all it may. */
  static readonly UDP_FULL_RETRY: IDuration = { value: 30, unit: DurationUnits.SECOND };
}

/** What a server answers a batch, as the status of the contract. */
export class IngestStatuses {
  static readonly OK = 200;
  static readonly BAD_REQUEST = 400;
  static readonly UNAUTHORIZED = 401;
  static readonly NOT_FOUND = 404;
  static readonly TOO_LARGE = 413;
  static readonly OTHER_VERSION = 426;
  static readonly FAILED = 500;
  /** Another process holds the database. */
  static readonly BUSY = 503;
  /** The token is bound to another database copy. */
  static readonly FORBIDDEN = 403;
  /** The batch names a number the sender was moved from: it registers, renames and sends again. */
  static readonly CONFLICT = 409;
  /** The token sent its share of the day. */
  static readonly SLOW_DOWN = 429;
}

/** The three calls a server answers. */
export class IngestRoutes extends ConstClass {
  static readonly EVENTS = 'events';
  static readonly ALLOCATE = 'allocate';
  static readonly REGISTER = 'register';
}

export type TIngestRoute = TConstValue<typeof IngestRoutes>;
