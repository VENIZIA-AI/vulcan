import type { UdpSession } from '../transports/udp-session.ts';
import { UdpWire } from '../transports/udp-wire.ts';
import { IngestUdpLimits } from './constants.ts';
import type { IUdpActive, IUdpGrant, IUdpHello, IUdpSource } from './types.ts';
import { UdpBatchLedger } from './udp-ledger.ts';

interface IPending {
  key: string;
  /** Where the cookie of its HELLO was proved. */
  proven: IUdpSource;
  pair: string;
  reply: Buffer;
  session: UdpSession;
  expires: number;
  /** The refusal of its token, said again to every later AUTH. */
  refusal: number | undefined;
}

interface IEntry {
  session: UdpSession;
  active: IUdpActive;
  /** The order of authentication, which "oldest" goes by. */
  order: number;
  seen: number;
  proven: IUdpSource;
}

/**
 * The sessions of a udp server: those whose handshake was answered, and those a token authenticated. Both are bounded, and a
 * session belongs to the one process that keeps this table, with its counters. All a session holds is here, so whatever ends
 * it frees it: a listener keeps nothing of its own by session id.
 *
 * `now` is a clock that never goes back, such as `performance.now()`.
 */
export class UdpSessionTable {
  /** By session id, oldest first: every entry lives as long, so the order of adding is the order of expiry. */
  private readonly pending = new Map<string, IPending>();
  /** The session id of each pending HELLO. */
  private readonly hellos = new Map<string, string>();
  private readonly pairs = new Map<string, number>();
  /** By session id, the one heard from longest ago first. */
  private readonly active = new Map<string, IEntry>();
  private authenticated = 0;

  /** The REPLY a HELLO got before, while its handshake is pending. */
  replyTo(opts: { hello: IUdpHello; now: number }): Buffer | undefined {
    this.expire(opts);

    const sessionId = this.hellos.get(UdpSessionTable.keyOf(opts.hello));

    return sessionId === undefined ? undefined : this.pending.get(sessionId)?.reply;
  }

  /** Whether this source and client random hold all the entries they may. */
  isCrowded(opts: { hello: IUdpHello; now: number }): boolean {
    this.expire(opts);

    return (
      (this.pairs.get(UdpSessionTable.pairOf(opts.hello)) ?? 0) >= IngestUdpLimits.PENDING_PER_HELLO
    );
  }

  add(opts: {
    hello: IUdpHello;
    sessionId: Buffer;
    reply: Buffer;
    session: UdpSession;
    now: number;
  }): void {
    this.expire(opts);

    // Added again, it takes the place of what it was, so each map holds it once and the order of expiry stays.
    const sessionId = opts.sessionId.toString('hex');
    const key = UdpSessionTable.keyOf(opts.hello);

    this.forget({ sessionId });
    this.forget({ sessionId: this.hellos.get(key) ?? '' });

    const [oldest] = this.pending.keys();

    // A flood of handshakes cannot keep a real one out: the oldest gives way.
    if (this.pending.size >= IngestUdpLimits.PENDING_MAX && oldest !== undefined) {
      this.forget({ sessionId: oldest });
    }

    const pair = UdpSessionTable.pairOf(opts.hello);

    this.pending.set(sessionId, {
      key,
      pair,
      reply: opts.reply,
      session: opts.session,
      expires: opts.now + IngestUdpLimits.PENDING_MS,
      refusal: undefined,
      proven: { address: opts.hello.address, port: opts.hello.port },
    });
    this.hellos.set(key, sessionId);
    this.pairs.set(pair, (this.pairs.get(pair) ?? 0) + 1);
  }

  /**
   * What a DATA datagram carries, under the session it names; `undefined` when there is none, or its tag does not verify.
   * Only a datagram that verifies keeps an authenticated session from going idle: the id it names is no secret.
   *
   * `isProven` says whether `source` is the address the cookie of the handshake proved. Only there may an answer be longer
   * than what asked for it: the holder of the keys can send from any address it likes, so a datagram from one proves
   * nothing. A client whose address changed proves the new one with its next handshake.
   */
  open(opts: {
    datagram: Buffer;
    source: IUdpSource;
    now: number;
  }): { sessionId: Buffer; plaintext: Buffer; isProven: boolean; active?: IUdpActive } | undefined {
    const data = UdpWire.dataOf(opts);

    if (data === undefined) {
      return undefined;
    }

    const { sessionId } = data;
    const found = this.find({ sessionId, now: opts.now });
    const opened = found?.session.open(opts);

    if (found === undefined || opened === undefined) {
      return undefined;
    }

    const key = sessionId.toString('hex');
    const active = this.active.get(key);
    const proven = (active ?? this.pending.get(key))?.proven;

    if (active !== undefined) {
      active.seen = opts.now;
      this.active.delete(key);
      this.active.set(key, active);
    }

    return {
      sessionId,
      plaintext: opened.plaintext,
      isProven: proven !== undefined && UdpSessionTable.isSame(proven, opts.source),
      ...(found.active === undefined ? {} : { active: found.active }),
    };
  }

  /** The session of an id, without a word from its client: it keeps nothing alive. */
  find(opts: {
    sessionId: Buffer;
    now: number;
  }): { session: UdpSession; active?: IUdpActive } | undefined {
    this.expire(opts);

    const sessionId = opts.sessionId.toString('hex');
    const active = this.active.get(sessionId);

    if (active !== undefined) {
      return { session: active.session, active: active.active };
    }

    const pending = this.pending.get(sessionId);

    return pending === undefined ? undefined : { session: pending.session };
  }

  /**
   * What the AUTH of a session is answered: 200, 401 for no `grant`, 429 for a full table; `undefined` for a session that
   * is not here. A refusal stays while the handshake is pending. A token at its cap loses its own oldest session. The first
   * 200 makes the session's ledger over `grant.store`. An active session is 200 whatever the AUTH says, since only the
   * holder of its keys can send one: a listener checks the token again with every batch.
   */
  authenticate(opts: {
    sessionId: Buffer;
    grant: IUdpGrant | undefined;
    now: number;
  }): 200 | 401 | 429 | undefined {
    const found = this.find(opts);

    if (found === undefined) {
      return undefined;
    }

    if (found.active !== undefined) {
      return 200;
    }

    const sessionId = opts.sessionId.toString('hex');
    const pending = this.pending.get(sessionId);

    if (pending === undefined) {
      return undefined;
    }

    if (pending.refusal === 401 || opts.grant === undefined) {
      pending.refusal = 401;

      return 401;
    }

    if (pending.refusal === 429) {
      return 429;
    }

    const { tokenId, store } = opts.grant;
    const own = [...this.active]
      .filter(([, one]) => {
        return one.active.tokenId === tokenId;
      })
      .toSorted(([, left], [, right]) => {
        return left.order - right.order;
      });
    const [first] = own;

    if (own.length >= IngestUdpLimits.SESSIONS_PER_TOKEN && first !== undefined) {
      this.active.delete(first[0]);
    }

    if (this.active.size >= IngestUdpLimits.SESSIONS_MAX) {
      pending.refusal = 429;

      return 429;
    }

    this.authenticated += 1;
    this.active.set(sessionId, {
      session: pending.session,
      active: { tokenId, ledger: new UdpBatchLedger({ store }) },
      order: this.authenticated,
      seen: opts.now,
      proven: pending.proven,
    });
    this.forget({ sessionId });

    return 200;
  }

  /** Ends an authenticated session: its keys, its ledger and what it holds of a long event. */
  end(opts: { sessionId: Buffer }): void {
    this.active.delete(opts.sessionId.toString('hex'));
  }

  /**
   * Ends what is idle or pending too long, and drops the long events with no part for 5 s. Every call that finds a session
   * does the first for itself; a server that hears nothing, or nothing but whole events, needs this on a timer.
   */
  sweep(opts: { now: number }): void {
    this.expire(opts);

    const activeSessions = this.active.values();

    for (const entry of activeSessions) {
      entry.active.ledger.reassembly.expire(opts);
    }
  }

  private expire(opts: { now: number }): void {
    for (const [sessionId, one] of this.pending) {
      if (one.expires > opts.now) {
        break;
      }

      this.forget({ sessionId });
    }

    for (const [sessionId, one] of this.active) {
      if (opts.now - one.seen < IngestUdpLimits.SESSION_IDLE_MS) {
        break;
      }

      this.active.delete(sessionId);
    }
  }

  private forget(opts: { sessionId: string }): void {
    const one = this.pending.get(opts.sessionId);

    if (one === undefined) {
      return;
    }

    const left = (this.pairs.get(one.pair) ?? 1) - 1;

    this.pending.delete(opts.sessionId);
    this.hellos.delete(one.key);

    if (left > 0) {
      this.pairs.set(one.pair, left);
    } else {
      this.pairs.delete(one.pair);
    }
  }

  private static isSame(left: IUdpSource, right: IUdpSource): boolean {
    return left.port === right.port && left.address.equals(right.address);
  }

  private static pairOf(hello: IUdpHello): string {
    return `${hello.address.toString('hex')} ${hello.port} ${hello.random.toString('hex')}`;
  }

  private static keyOf(hello: IUdpHello): string {
    return `${UdpSessionTable.pairOf(hello)} ${hello.ephemeral.toString('hex')}`;
  }
}
