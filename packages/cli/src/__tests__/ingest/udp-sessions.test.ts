import { describe, expect, test } from 'bun:test';
import { UdpSessionTable } from '../../ingest/index.ts';
import { UdpSession } from '../../transports/udp-session.ts';

const hello = (mark: number, ephemeral = 0) => {
  return {
    address: Buffer.alloc(16, mark),
    port: 4000,
    random: Buffer.alloc(16, mark),
    ephemeral: Buffer.alloc(32, ephemeral),
  };
};

const idOf = (mark: number): Buffer => {
  const id = Buffer.alloc(8);

  id.writeUInt32BE(mark);

  return id;
};

const table = () => {
  return new UdpSessionTable();
};

const HERE = { address: Buffer.alloc(16, 9), port: 4000 };

const THERE = { address: Buffer.alloc(16, 8), port: 4000 };

const keysOf = (mark: number) => {
  return {
    sessionId: idOf(mark),
    clientToServer: Buffer.alloc(32, 1),
    serverToClient: Buffer.alloc(32, 2),
  };
};

const sessionOf = (mark: number): UdpSession => {
  return UdpSession.ofServer({ keys: keysOf(mark) });
};

const clients = new Map<number, UdpSession>();

/** A datagram of the client of session `mark`, as it would come. */
const from = (mark: number): Buffer => {
  const client = clients.get(mark) ?? new UdpSession(keysOf(mark));

  clients.set(mark, client);

  const sealed = client.seal({ plaintext: Buffer.from('still here') });

  return 'datagram' in sealed ? sealed.datagram : Buffer.alloc(0);
};

const made = new Map<number, UdpSession>();

const grant = (tokenId: string | undefined) => {
  return tokenId === undefined
    ? undefined
    : {
        tokenId,
        store: () => {
          return [];
        },
      };
};

const add = (into: UdpSessionTable, mark: number, now = 0): Buffer => {
  const sessionId = idOf(mark);

  const session = sessionOf(mark);

  made.set(mark, session);
  clients.delete(mark);
  into.add({
    hello: hello(mark % 256, Math.floor(mark / 256)),
    sessionId,
    reply: Buffer.from(`reply ${mark}`),
    session,
    now,
  });

  return sessionId;
};

describe('pending handshakes', () => {
  test('a repeated HELLO is found, by all four of its parts', () => {
    const sessions = table();

    add(sessions, 1);

    expect(sessions.replyTo({ hello: hello(1), now: 4999 })?.toString()).toBe('reply 1');
    expect(sessions.replyTo({ hello: hello(1, 9), now: 0 })).toBeUndefined();
    expect(sessions.replyTo({ hello: hello(1), now: 5000 })).toBeUndefined();
  });

  test('two ephemerals of one source and random, no third', () => {
    const sessions = table();

    add(sessions, 1);
    expect(sessions.isCrowded({ hello: hello(1, 1), now: 0 })).toBe(false);
    add(sessions, 257);

    expect(sessions.isCrowded({ hello: hello(1, 2), now: 0 })).toBe(true);
    expect(sessions.isCrowded({ hello: hello(1, 2), now: 5000 })).toBe(false);
  });

  test('the table holds 512, and a new one takes the place of the oldest', () => {
    const sessions = table();

    for (let mark = 1; mark <= 513; mark++) {
      add(sessions, mark);
    }

    expect(sessions.find({ sessionId: idOf(1), now: 0 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(2), now: 0 })?.session).toBe(made.get(2));
  });
});

describe('the token', () => {
  const admit = (sessions: UdpSessionTable, mark: number, tokenId: string | undefined, now = 0) => {
    return sessions.authenticate({
      sessionId: add(sessions, mark, now),
      grant: grant(tokenId),
      now,
    });
  };

  test('a good one makes the session active, which then outlives the handshake', () => {
    const sessions = table();

    expect(admit(sessions, 1, 'a')).toBe(200);
    expect(sessions.open({ datagram: from(1), source: HERE, now: 299_999 })?.active).toBeDefined();
    expect(sessions.authenticate({ sessionId: idOf(1), grant: grant('a'), now: 300_000 })).toBe(
      200,
    );
    expect(sessions.find({ sessionId: idOf(1), now: 600_000 })).toBeUndefined();
  });

  // The ledger lives with the entry, so whatever ends the session frees it.
  test('the ledger of a session is the table’s, one from the first good AUTH on', () => {
    const sessions = table();

    admit(sessions, 1, 'a');

    const first = sessions.find({ sessionId: idOf(1), now: 0 })?.active;

    sessions.authenticate({ sessionId: idOf(1), grant: grant('a'), now: 1 });

    expect(first?.tokenId).toBe('a');
    expect(first?.ledger).toBe(sessions.find({ sessionId: idOf(1), now: 1 })?.active?.ledger);
  });

  test('a bad one is answered 401 again, and a later good one does not revive it', () => {
    const sessions = table();

    expect(admit(sessions, 1, undefined)).toBe(401);
    expect(sessions.authenticate({ sessionId: idOf(1), grant: grant('a'), now: 100 })).toBe(401);
    expect(
      sessions.authenticate({ sessionId: idOf(1), grant: grant('a'), now: 5000 }),
    ).toBeUndefined();
  });

  test('four sessions a token, its own oldest gives way', () => {
    const sessions = table();

    admit(sessions, 1, 'b');

    for (let mark = 2; mark <= 6; mark++) {
      expect(admit(sessions, mark, 'a')).toBe(200);
    }

    expect(sessions.find({ sessionId: idOf(2), now: 0 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(3), now: 0 })?.active).toBeDefined();
    expect(sessions.find({ sessionId: idOf(1), now: 0 })?.active).toBeDefined();
  });

  test('the oldest is by when it was authenticated, not by when it was last heard', () => {
    const sessions = table();

    for (let mark = 1; mark <= 4; mark++) {
      admit(sessions, mark, 'a');
    }

    sessions.open({ datagram: from(1), source: HERE, now: 1 });
    admit(sessions, 5, 'a', 2);

    expect(sessions.find({ sessionId: idOf(1), now: 2 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(2), now: 2 })?.active).toBeDefined();
  });

  test('only a datagram whose tag verifies keeps a session from going idle', () => {
    const sessions = table();

    admit(sessions, 1, 'a');
    admit(sessions, 2, 'b');

    const forged = from(1);

    forged[forged.length - 1] = (forged.at(-1) ?? 0) ^ 1;

    expect(sessions.open({ datagram: forged, source: HERE, now: 200_000 })).toBeUndefined();
    sessions.find({ sessionId: idOf(1), now: 200_000 });
    expect(
      sessions.open({ datagram: from(2), source: HERE, now: 200_000 })?.plaintext.toString(),
    ).toBe('still here');

    expect(sessions.find({ sessionId: idOf(1), now: 300_000 })).toBeUndefined();
    expect(sessions.find({ sessionId: idOf(2), now: 300_000 })?.active).toBeDefined();
  });

  test('adding a handshake twice leaves one', () => {
    const sessions = table();

    add(sessions, 1);
    add(sessions, 1, 100);

    expect(sessions.isCrowded({ hello: hello(1, 5), now: 100 })).toBe(false);
  });

  test('a full table answers 429 and evicts no one else', () => {
    const sessions = table();

    for (let mark = 1; mark <= 1000; mark++) {
      admit(sessions, mark, `token ${Math.ceil(mark / 4)}`);
    }

    expect(admit(sessions, 1001, 'new')).toBe(429);
    expect(sessions.authenticate({ sessionId: idOf(1001), grant: grant('new'), now: 1 })).toBe(429);
    expect(sessions.find({ sessionId: idOf(1), now: 0 })?.active).toBeDefined();
    // A token at its cap trades one of its own, full table or not.
    expect(admit(sessions, 1002, 'token 1')).toBe(200);
    // Idle ones make room.
    expect(admit(sessions, 1003, 'new', 300_000)).toBe(200);
  });
});

describe('where an answer may be longer than what asked for it', () => {
  /** The address the cookie of session 1 proved. */
  const PROVEN = hello(1);

  const admitted = () => {
    const sessions = table();

    sessions.authenticate({ sessionId: add(sessions, 1), grant: grant('a'), now: 0 });

    return sessions;
  };

  const proven = (sessions: UdpSessionTable, source: typeof HERE) => {
    return sessions.open({ datagram: from(1), source, now: 1 })?.isProven;
  };

  test('at the address its handshake proved, also before a token', () => {
    const pending = table();

    add(pending, 1);

    expect(proven(pending, PROVEN)).toBe(true);
    expect(proven(admitted(), PROVEN)).toBe(true);
  });

  test('nowhere else, however often or late a datagram comes from there', () => {
    const sessions = admitted();

    const elsewhere = [proven(sessions, THERE), proven(sessions, THERE), proven(sessions, HERE)];

    expect(elsewhere).toEqual([false, false, false]);
    expect(proven(sessions, { ...PROVEN, port: PROVEN.port + 1 })).toBe(false);
    expect(proven(sessions, PROVEN)).toBe(true);
  });
});

describe('a sweep, for a server that hears nothing', () => {
  const part = (index: number) => {
    return {
      seq: 1,
      project: 'ACME',
      id: 'event-long-0001',
      index,
      of: 3,
      round: 1,
      data: Buffer.alloc(704, 'x').toString('base64'),
    };
  };

  test('drops a long event with no part for 5 s, and the session stays', () => {
    const sessions = table();
    const sessionId = add(sessions, 1);

    sessions.authenticate({ sessionId, grant: grant('t'), now: 0 });

    const reassembly = sessions.find({ sessionId, now: 0 })?.active?.ledger.reassembly;

    reassembly?.feed({ part: part(1), batch: 1, now: 0 });
    sessions.sweep({ now: 5000 });
    expect(reassembly?.isOpen).toBe(true);

    sessions.sweep({ now: 5001 });
    expect(reassembly?.isOpen).toBe(false);
    expect(sessions.find({ sessionId, now: 5001 })?.active).toBeDefined();
    // As after a part that came late: the round is lost, and the next one starts afresh.
    expect(reassembly?.feed({ part: part(2), batch: 2, now: 5002 })).toBe('lost');
  });

  test('forgets what is idle or pending too long', () => {
    const sessions = table();
    const idle = add(sessions, 1);

    sessions.authenticate({ sessionId: idle, grant: grant('t'), now: 0 });

    const pending = add(sessions, 2);

    sessions.sweep({ now: 300_000 });

    // Asked at 0, where nothing is old: what is gone, the sweep removed.
    expect(sessions.find({ sessionId: idle, now: 0 })).toBeUndefined();
    expect(sessions.find({ sessionId: pending, now: 0 })).toBeUndefined();
  });
});
