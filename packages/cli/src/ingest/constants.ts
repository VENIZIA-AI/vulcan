import { ConstClass } from '../common/types.ts';

/** What a server does with one part: `held` is the last part waiting for the others, `ignored` gets no ack. */
export class PartAnswers extends ConstClass {
  static readonly BUFFERED = 'buffered';
  static readonly HELD = 'held';
  static readonly COMPLETE = 'complete';
  static readonly LOST = 'lost';
  static readonly IGNORED = 'ignored';
}

/** The bounds of a udp server: everything it keeps for a client has one. */
export class IngestUdpLimits {
  static readonly COOKIE_ROTATE_MS = 60_000;
  /** Handshakes answered but not yet authenticated; the oldest gives way. */
  static readonly PENDING_MAX = 512;
  static readonly PENDING_MS = 5000;
  /** Ephemeral keys of one source and client random. */
  static readonly PENDING_PER_HELLO = 2;
  static readonly HANDSHAKES_PER_SECOND = 128;
  static readonly SOURCE_BURST = 5;
  static readonly SOURCE_PER_SECOND = 1;
  static readonly SOURCES_MAX = 4096;
  static readonly SESSIONS_MAX = 1000;
  static readonly SESSION_IDLE_MS = 300_000;
  static readonly SESSIONS_PER_TOKEN = 4;
  static readonly REASSEMBLY_MS = 5000;
  /** Long events remembered as stored, refused or dropped, of each kind. */
  static readonly REMEMBERED = 16;
}
