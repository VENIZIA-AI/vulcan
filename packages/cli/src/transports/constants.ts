import { ConstClass } from '../common/types.ts';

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
  /** Half the counter of a key, so a session is renewed long before its key is spent. */
  static readonly ROTATE_PACKETS_MAX = 2 ** 31;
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
  /** The lowest TLS version a shipper speaks, in the two forms Bun takes: `fetch` the number, `node:tls` the name. */
  static readonly TLS_FLOOR = { NUMBER: 772, NAME: 'TLSv1.3' } as const;
  /** A token shorter than this cannot be cut out of an error text without showing what it is. */
  static readonly MIN_REDACTABLE_TOKEN = 8;
  /** The longest first frame, the one with the token: a server reads no more before it knows the sender. */
  static readonly MAX_AUTH_FRAME_BYTES = 4096;
  /** The longest frame a tcp shipper sends: the server drops a longer one. */
  static readonly MAX_FRAME_BYTES = 1_048_576;
  /** The longest answer of a server that is read: an ack lists at most the refused events of one batch. */
  static readonly MAX_ANSWER_BYTES = 65_536;
  /**
   * A register answers every number it was sent, so its answer can be many times the 1 MiB of the request: a request holds fewer
   * than `MAX_FRAME_BYTES / 6` distinct numbers, and each answers with at most 66 bytes (two ids of 23 characters).
   */
  static readonly MAX_REGISTER_ANSWER_BYTES = Math.ceil(TransportLimits.MAX_FRAME_BYTES / 6) * 66;
  /** The largest CA or certificate file whose content a halt fingerprint hashes. */
  static readonly MAX_HASHED_FILE_BYTES = 65_536;
  /** The shortest wait a `Retry-After` can ask for. */
  static readonly RETRY_AFTER_MIN_MS = 1000;
  /** After this many events refused one after another the transport halts instead of draining the log. */
  static readonly MAX_REFUSED_IN_A_ROW = 10;
}

/** The timers of a shipper: a lock is alive for `STALE_MS` after its last beat, and a shipper beats every `HEARTBEAT_MS`. */
export class ShipperConstants {
  static readonly HEARTBEAT_MS = 5000;
  /** The longest a tcp or udp shipper waits for the numbers of its project to be registered. */
  static readonly HOLD_CAP_MS = 15 * 60 * 1000;
  static readonly STALE_MS = 15_000;
  /** A shipper with nothing to send leaves after this long. */
  static readonly IDLE_MS = 60_000;
  /** How often a shipper with nothing to send looks at the log again. */
  static readonly POLL_MS = 500;
  static readonly BACKOFF_CAP_MS = 300_000;
  /** The wait for a lock on a parent's database: the writer of that project holds it for milliseconds. */
  static readonly PARENT_BUSY_MS = 250;
  /** The parent's shippers are woken at most this often by one child. */
  static readonly WAKE_EVERY_MS = 5000;
}

/** Why a row is in `ship_dead`: a server or a parent refused that one event for good. */
export class ShipDeadReasons extends ConstClass {
  static readonly BAD_EVENT = 'bad_event';
  static readonly SCOPE = 'scope';
  static readonly TOO_BIG = 'too_big';
  /** A long event over udp whose parts the server dropped, round after round. */
  static readonly FRAGMENT_LOST = 'fragment_lost';
}

/** What a fenced write of a shipper came to. */
export class ShipWriteResults extends ConstClass {
  static readonly DONE = 'done';
  /** The lock is no longer this shipper's. */
  static readonly LOST = 'lost';
  /** The destination of the cursor changed under this shipper. */
  static readonly MOVED = 'moved';
}

/** What one try to send a batch came to. */
export class ShipStatuses extends ConstClass {
  /** Taken: the cursor moves to `ackedSeq`, and every `dead` row is written to `ship_dead`. */
  static readonly SENT = 'sent';
  /** Not taken, try the same batch again later. */
  static readonly RETRY = 'retry';
  /** The batch is refused as it is (400, 413): send half of it, and at one event dead-letter that event. */
  static readonly SPLIT = 'split';
  /** The destination refuses this shipper until the owner acts (401, 403, a pin failure): stop, and say so once. */
  static readonly HALT = 'halt';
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

/** The calls to the allocating server. */
export class AllocatorConstants {
  /** How long `vulcan flow` waits for a number, and how long one call may take. */
  static readonly BUDGET_MS = 2000;
  /** How long a register holds its lease: past it, a register that was killed no longer stops another. */
  static readonly LEASE_MS = 10_000;
  /** How long one resolve pass of the shipper may take in all: below its heartbeat. */
  static readonly PASS_MS = 4000;
  /** How many temporary ids one batch of the shipper resolves. */
  static readonly RESOLVE = 5;
  /** Joined to the entry's `url`. */
  static readonly FLOW_PATH = '/flow';
  static readonly REGISTER_PATH = '/flow/register';
}

/** The first byte of a udp datagram. */
export class UdpMessageTypes extends ConstClass {
  static readonly HELLO0 = 1;
  static readonly COOKIE = 2;
  static readonly HELLO = 3;
  static readonly REPLY = 4;
  static readonly DATA = 5;
}

/** The first byte of what a DATA datagram holds once opened. */
export class UdpPayloadTypes extends ConstClass {
  static readonly AUTH = 1;
  static readonly EVENTS = 2;
  static readonly ACK = 3;
}

/** Why a session seals nothing. */
export class UdpSealRefusals extends ConstClass {
  static readonly SPENT = 'spent';
  static readonly TOO_BIG = 'too_big';
}

/** The curves of the udp handshake, by the names a JSON Web Key gives them. */
export class UdpCurves extends ConstClass {
  static readonly X25519 = 'X25519';
  static readonly ED25519 = 'Ed25519';
}

/** The sizes of the udp protocol, in bytes, and its other fixed numbers. */
export class UdpConstants {
  static readonly VERSION = 1;
  /** How many cookies of one attempt are sent again on a timeout. */
  static readonly COOKIES_KEPT = 8;
  /** How many datagrams a client holds unread: twice the widest window. */
  static readonly INBOX_DATAGRAMS = 128;
  /** What separates the signatures and keys of this protocol from any other use of a server key. */
  static readonly LABEL = 'vulz-udp-v1';
  static readonly KEY_BYTES = 32;
  /** The three outputs of the key schedule: two keys and the session id. */
  static readonly SCHEDULE_BYTES = 72;
  static readonly RANDOM_BYTES = 16;
  static readonly COOKIE_BYTES = 32;
  static readonly PUBLIC_KEY_BYTES = 32;
  static readonly SIGNATURE_BYTES = 64;
  /** HELLO0 and HELLO are padded with zeros to this, so no answer is longer than what asked for it. */
  static readonly HELLO_BYTES = 128;
  static readonly COOKIE_MESSAGE_BYTES = 50;
  static readonly REPLY_BYTES = 114;
  static readonly SESSION_ID_BYTES = 8;
  /** Type, session id and counter: also the additional data of the GCM. */
  static readonly HEADER_BYTES = 17;
  static readonly TAG_BYTES = 16;
  static readonly MIN_DATA_BYTES = 36;
  /** An IPv6 minimum MTU of 1280 less the headers, with room to spare. */
  static readonly MAX_DATAGRAM_BYTES = 1200;
  static readonly AUTH_MIN_DATAGRAM_BYTES = 128;
  /** A counter at or above this is dropped: a key is retired before it. */
  static readonly COUNTER_LIMIT = 2 ** 32;
  /** The waits of a client; a test gives shorter ones. */
  static readonly TIMERS = {
    /** HELLO0 or HELLO is sent again after this, then after twice and four times as long. */
    helloMs: 1000,
    handshakeMs: 10_000,
    authMs: 250,
    authTries: 8,
    /** The first wait for an ack; it doubles to the cap while none comes. */
    retransmitMs: 500,
    retransmitCapMs: 5000,
    /** This many waits in a row with no ack start a new session. */
    missed: 3,
    /** A session that counts no batch for this long is given up, whatever it answers. */
    stallMs: 60_000,
  };

  /** A long event the server dropped this many times is a dead letter. */
  static readonly LOST_ROUNDS = 5;
  /** Handshakes in a row with replies the pinned key did not verify before the owner is told. */
  static readonly PIN_FAILURES = 5;
  /** How far behind the highest counter a datagram may still come. */
  static readonly REPLAY_WINDOW = 1024;
  /** The slice of a line one part carries; its base64 fits a datagram with the longest envelope. */
  static readonly PART_BYTES = 704;
  /** Enough for the longest line the event table takes (64 KiB). */
  static readonly MAX_PARTS = 94;
  /** What a part may name its project and its event: with these the longest envelope still fits a datagram. */
  static readonly PART_PROJECT = /^[A-Z0-9]{2,8}$/;
  static readonly PART_ID = /^[A-Za-z0-9-]{8,64}$/;
  /** More would let the `flagged` and `rejected` lists of an ack outgrow a datagram. */
  static readonly MAX_BATCH_EVENTS = 6;
}

/** Why a server refused an event of a udp batch: the dead-letter reasons, and a fragmented event it lost part of. */
export class ShipRejectReasons extends ConstClass {
  static readonly BAD_EVENT = 'bad_event';
  static readonly SCOPE = 'scope';
  static readonly TOO_BIG = 'too_big';
  static readonly FRAGMENT_LOST = 'fragment_lost';
}
