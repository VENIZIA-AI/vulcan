import { ConstClass } from '../../common/types.ts';

/** The kinds of destination an event log is shipped to: a transport entry of the config has exactly one of these as its `type`. */
export class TransportTypes extends ConstClass {
  /** Another project's `vulz.db`, written by a relay in the same process tree. */
  static readonly PARENT = 'parent';
  static readonly HTTP = 'http';
  static readonly TCP = 'tcp';
  static readonly UDP = 'udp';
}

/** The limits and the defaults of the transport entries. */
export class TransportLimits {
  /** A name is a cursor key, a lock key, a command-line argument, a profile key and a part of a file name. */
  static readonly NAME = /^[a-z][a-z0-9-]{0,23}$/;
  /** Words `vulcan event ship` reads as a mode, so no entry may carry them. */
  static readonly RESERVED_NAMES: readonly string[] = ['wake', 'all'];
  /** The most entries in the list, and in the profile map: it bounds the shipper processes (one per entry), not the hook's work. */
  static readonly MAX_ENTRIES = 8;
  static readonly TIMEOUT_MS = 10_000;
  static readonly TIMEOUT_MS_MIN = 1000;
  static readonly TIMEOUT_MS_MAX = 120_000;
  static readonly BATCH_EVENTS = 200;
  static readonly BATCH_EVENTS_MAX = 1000;
  static readonly BATCH_BYTES = 262_144;
  static readonly BATCH_BYTES_MAX = 786_432;
  static readonly ROTATE_MS = 600_000;
  static readonly ROTATE_PACKETS = 100_000;
  static readonly WINDOW = 32;
  static readonly WINDOW_MAX = 64;
  /** The most pinned keys of one entry: one current and room for a rollover. */
  static readonly PINS_MAX = 4;
  /** A TLS pin: sha256 of the SPKI DER of the leaf certificate, in lowercase hex. */
  static readonly PIN = /^[0-9a-f]{64}$/;
  /** The raw Ed25519 public key of a udp server, in base64. */
  static readonly SERVER_KEY_BYTES = 32;
  /** The folder a secret file of an entry lives in, inside the project. */
  static readonly SECRETS_FOLDER = '.agents/local/secrets';
  /** The one name the db of a parent has. */
  static readonly PARENT_DB = 'vulz.db';
}

/** How loud a finding about the transports is. */
export class TransportLevels extends ConstClass {
  /** Fails the doctor. */
  static readonly ERROR = 'error';
  static readonly WARNING = 'warning';
  static readonly NOTE = 'note';
}

/** How a udp transport reaches the server. */
export class UdpFamilies extends ConstClass {
  static readonly IP4 = 'ip4';
  static readonly IP6 = 'ip6';
}
