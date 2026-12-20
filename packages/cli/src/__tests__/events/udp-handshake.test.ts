import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { UdpHandshake } from '../../transports/udp-handshake.ts';
import { UdpKeys } from '../../transports/udp-keys.ts';
import type { IUdpSessionKeys } from '../../transports/udp-keys.ts';
import type { UdpSession } from '../../transports/udp-session.ts';
import {
  cookieMessage,
  cookieOf,
  ephemeralOf,
  replyTo,
  SERVER_PUBLIC,
  serverOpen,
  serverSeal,
  serverSigningKey,
} from '../helpers/udp-handshake.helper.ts';

const serverKey = SERVER_PUBLIC.toString('base64');

const randomOf = (datagram: Buffer): Buffer => {
  return datagram.subarray(2, 18);
};

/** An attempt that has its cookie: the HELLO is what it sends. */
const cookied = (opts: { handshake?: UdpHandshake } = {}) => {
  const handshake = opts.handshake ?? new UdpHandshake({ serverKey });
  const random = randomOf(handshake.send);
  const cookie = randomBytes(32);
  const answered = handshake.receive({ datagram: cookieMessage({ random, cookie }) });

  return { handshake, random, cookie, answered, hello: handshake.send };
};

const reply = (hello: Buffer, changes: Partial<Parameters<typeof replyTo>[0]> = {}) => {
  return replyTo({ hello, ephemeral: UdpKeys.ephemeral(), random: randomBytes(16), ...changes });
};

const connected = (): { session: UdpSession; keys: IUdpSessionKeys } => {
  const { handshake, hello } = cookied();
  const { datagram, keys } = reply(hello);
  const done = handshake.receive({ datagram });

  if (done === undefined || !('session' in done) || keys === undefined) {
    throw new Error('no session');
  }

  return { session: done.session, keys };
};

describe('the handshake of the client', () => {
  test('HELLO0, then HELLO with the cookie and the same random, then a session on a signed REPLY', () => {
    const { hello, random, cookie, answered, handshake } = cookied();

    expect(answered).toEqual({ answer: hello });
    expect(hello.subarray(2, 34)).toEqual(cookie);
    expect(hello.subarray(66, 82)).toEqual(random);
    expect(handshake.receive({ datagram: reply(hello).datagram })).toHaveProperty('session');
    expect(handshake.badReplies).toBe(0);
  });

  test('a COOKIE for another random is dropped', () => {
    const handshake = new UdpHandshake({ serverKey });
    const first = handshake.send;
    const other = cookieMessage({ random: randomBytes(16), cookie: randomBytes(32) });

    expect(handshake.receive({ datagram: other })).toBeUndefined();
    expect(handshake.send).toEqual(first);
    expect(handshake.retransmits).toEqual([first]);
  });

  // Whoever can read HELLO0 and inject, but not drop, would else stall every attempt with one false COOKIE.
  test('every other COOKIE is answered too, and the REPLY to the real one makes the session', () => {
    const { handshake, random, hello } = cookied();
    const real = cookieMessage({ random, cookie: randomBytes(32) });
    const answered = handshake.receive({ datagram: real });
    const second = handshake.send;

    expect(answered).toEqual({ answer: second });
    expect(second.subarray(2, 34)).toEqual(real.subarray(18));
    expect(second.subarray(34)).toEqual(hello.subarray(34));
    expect(handshake.receive({ datagram: real })).toBeUndefined();
    expect(handshake.retransmits).toEqual([hello, second]);
    expect(handshake.receive({ datagram: reply(second).datagram })).toHaveProperty('session');
    expect(handshake.retransmits).toEqual([]);
  });

  test('only the last eight cookies are sent again', () => {
    const { handshake, random } = cookied();

    for (let at = 0; at < 20; at++) {
      handshake.receive({ datagram: cookieMessage({ random, cookie: randomBytes(32) }) });
    }

    expect(handshake.retransmits).toHaveLength(8);
    expect(handshake.retransmits.at(-1)).toEqual(handshake.send);
  });

  const flipped = (datagram: Buffer, at: number): Buffer => {
    const copy = Buffer.from(datagram);

    copy[at] = (copy[at] ?? 0) ^ 1;

    return copy;
  };

  test.each<[string, (reply: Buffer) => Buffer, number]>([
    [
      'another type',
      (good) => {
        return flipped(good, 0);
      },
      0,
    ],
    [
      'another version',
      (good) => {
        return flipped(good, 1);
      },
      0,
    ],
    [
      'a byte less',
      (good) => {
        return good.subarray(0, 113);
      },
      0,
    ],
    [
      'a byte more',
      (good) => {
        return Buffer.concat([good, Buffer.alloc(1)]);
      },
      0,
    ],
    [
      'a changed ephemeral key',
      (good) => {
        return flipped(good, 2);
      },
      1,
    ],
    [
      'a changed server random',
      (good) => {
        return flipped(good, 34);
      },
      1,
    ],
    [
      'a changed signature point',
      (good) => {
        return flipped(good, 50);
      },
      1,
    ],
    [
      'a changed signature scalar',
      (good) => {
        return flipped(good, 82);
      },
      1,
    ],
  ])('a REPLY with %s makes no session', (_, change, bad) => {
    const { handshake, hello } = cookied();
    const good = reply(hello).datagram;

    expect(handshake.receive({ datagram: change(good) })).toBeUndefined();
    expect(handshake.badReplies).toBe(bad);
    expect(handshake.receive({ datagram: good })).toHaveProperty('session');
  });

  test('a REPLY signed without the server key in the transcript makes no session', () => {
    const { handshake, hello } = cookied();
    const ephemeral = UdpKeys.ephemeral();
    const random = randomBytes(16);
    const unbound = Buffer.concat([
      Buffer.from('vulz-udp-v1'),
      Buffer.from([1]),
      hello.subarray(34, 82),
      ephemeral.publicKey,
      random,
    ]);
    const datagram = Buffer.concat([
      Buffer.from([4, 1]),
      ephemeral.publicKey,
      random,
      sign(null, unbound, serverSigningKey()),
    ]);

    expect(handshake.receive({ datagram })).toBeUndefined();
    expect(handshake.badReplies).toBe(1);
  });

  test.each([
    ['a key of small order', Buffer.alloc(32).toString('base64')],
    ['31 bytes', Buffer.alloc(31, 1).toString('base64')],
    ['no base64', 'not a key'],
  ])('no attempt starts with %s for a server key', (_, bad) => {
    expect(() => {
      return new UdpHandshake({ serverKey: bad });
    }).toThrow();
  });

  test('the transcript and the schedule take inputs of their lengths only', () => {
    const key = Buffer.alloc(32, 1);
    const random = Buffer.alloc(16, 1);
    const parts = {
      serverKey: key,
      clientEphemeral: key,
      clientRandom: random,
      serverEphemeral: key,
      serverRandom: random,
    };
    const inputs = { shared: key, clientRandom: random, serverRandom: random, transcript: key };

    const partNames = Object.keys(parts);

    for (const name of partNames) {
      expect(() => {
        return UdpKeys.transcript({ ...parts, [name]: Buffer.alloc(8) });
      }).toThrow();
    }

    for (const name of ['shared', 'clientRandom', 'serverRandom']) {
      expect(() => {
        return UdpKeys.schedule({ ...inputs, [name]: Buffer.alloc(8) });
      }).toThrow();
    }
  });

  test('a REPLY before the COOKIE is dropped', () => {
    const handshake = new UdpHandshake({ serverKey });
    const early = reply(Buffer.alloc(128, 1)).datagram;

    expect(handshake.receive({ datagram: early })).toBeUndefined();
    expect(handshake.badReplies).toBe(0);
  });

  test('a REPLY the pinned key did not sign is counted and does not end the attempt', () => {
    const { handshake, hello } = cookied();
    const other = generateKeyPairSync('ed25519').privateKey;
    const earlier = reply(cookied().hello).datagram;

    const badDatagrams = [reply(hello, { signing: other }).datagram, earlier];

    for (const datagram of badDatagrams) {
      expect(handshake.receive({ datagram })).toBeUndefined();
    }

    expect(handshake.badReplies).toBe(2);
    expect(handshake.receive({ datagram: reply(hello).datagram })).toHaveProperty('session');
  });

  test('only the first REPLY that verifies makes keys', () => {
    const { handshake, hello } = cookied();
    const { datagram } = reply(hello);

    handshake.receive({ datagram });

    expect(handshake.receive({ datagram })).toBeUndefined();
    expect(handshake.receive({ datagram: reply(hello).datagram })).toBeUndefined();
  });

  // The seven low-order u values of curve25519, each with and without bit 255.
  const p = 2n ** 255n - 19n;
  const lowOrder = [
    0n,
    1n,
    325606250916557431795983626356110631294008115727848805560023387167927233504n,
    39382357235489614581723060781553021112529911719440698176882885853963445705823n,
    p - 1n,
    p,
    p + 1n,
  ].flatMap((u): [string, string][] => {
    return [0, 0x80].map((high) => {
      const point = Buffer.from(u.toString(16).padStart(64, '0'), 'hex').reverse();

      point[31] = (point[31] ?? 0) | high;

      return [`${u.toString(16).slice(0, 8)} bit ${high}`, point.toString('hex')];
    });
  });

  test.each(lowOrder)('a signed REPLY whose ephemeral key is %s makes no session', (_, hex) => {
    const { handshake, hello } = cookied();
    const { datagram } = reply(hello, { publicKey: Buffer.from(hex, 'hex') });

    expect(handshake.receive({ datagram })).toBeUndefined();
    expect(handshake.badReplies).toBe(0);
  });

  test('two attempts share neither the random nor the ephemeral key', () => {
    const a = cookied();
    const b = cookied();

    expect(a.random).not.toEqual(b.random);
    expect(a.hello.subarray(34, 66)).not.toEqual(b.hello.subarray(34, 66));
  });
});

describe('a session', () => {
  test('it opens a counter once, and a forged datagram moves nothing', () => {
    const { session, keys } = connected();
    const body = Buffer.from([3, 0x7b, 0x7d]);

    const at = (counter: number): Buffer => {
      return serverSeal({ keys, counter, plaintext: body });
    };

    const forged = at(1_000_000);

    forged[forged.length - 1] = (forged.at(-1) ?? 0) ^ 1;

    expect(session.open({ datagram: at(7) })?.counter).toBe(7);
    expect(session.open({ datagram: at(7) })).toBeUndefined();
    expect(session.open({ datagram: forged })).toBeUndefined();
    // Still within the window: the forged one did not move it.
    expect(session.open({ datagram: at(6) })?.counter).toBe(6);
  });

  const plaintext = Buffer.from([2, 0x7b, 0x7d]);

  const sealed = (session: UdpSession): Buffer => {
    const result = session.seal({ plaintext });

    return 'datagram' in result ? result.datagram : Buffer.alloc(0);
  };

  test('each seal takes the next counter, and the server opens it', () => {
    const { session, keys } = connected();
    const first = sealed(session);
    const second = sealed(session);

    expect(first.readBigUInt64BE(9)).toBe(0n);
    expect(second.readBigUInt64BE(9)).toBe(1n);
    expect(second.subarray(17)).not.toEqual(first.subarray(17));
    expect(serverOpen({ keys, datagram: first })).toEqual(plaintext);
  });

  test('it opens what the server sealed, and nothing changed, shortened, of another session or its own', () => {
    const { session, keys } = connected();
    const good = serverSeal({ keys, counter: 5, plaintext });

    const flipped = (at: number): Buffer => {
      const copy = Buffer.from(good);

      copy[at] = (copy[at] ?? 0) ^ 1;

      return copy;
    };

    expect(session.open({ datagram: good })).toEqual({ counter: 5, plaintext });

    // The session id, the counter, the ciphertext and the tag.
    const badDatagrams = [flipped(1), flipped(16), flipped(17), flipped(good.length - 1)];

    for (const datagram of badDatagrams) {
      expect(session.open({ datagram })).toBeUndefined();
    }

    expect(session.open({ datagram: good.subarray(0, -4) })).toBeUndefined();
    expect(session.open({ datagram: sealed(connected().session) })).toBeUndefined();
    expect(session.open({ datagram: sealed(session) })).toBeUndefined();
  });

  test('a plaintext too long for a datagram is not sealed and takes no counter', () => {
    const { session } = connected();

    expect(session.seal({ plaintext: Buffer.alloc(1168) })).toEqual({ refused: 'too_big' });
    expect(sealed(session).readBigUInt64BE(9)).toBe(0n);
  });

  test('a key is retired at 2^32 - 1 datagrams, and says so', () => {
    const { session } = connected();

    Reflect.set(session, 'counter', 2 ** 32 - 2);

    expect(sealed(session).readBigUInt64BE(9)).toBe(2n ** 32n - 2n);
    expect(session.seal({ plaintext })).toEqual({ refused: 'spent' });
  });
});

/**
 * One handshake with every input fixed. The values come from a second implementation, written from the specification alone by
 * an author who did not read this code.
 */
const VECTOR = {
  hello0: '010111111111111111111111111111111111' + '00'.repeat(110),
  cookieMessage:
    '0201111111111111111111111111111111115732f636deba6fb74360543f98f5da862bd0e019f3bd092a68fa0eacf5e2' +
    '69b3',
  hello:
    '03015732f636deba6fb74360543f98f5da862bd0e019f3bd092a68fa0eacf5e269b38520f0098930a754748b7ddcb43e' +
    'f75a0dbf3a0d26381af4eba4a98eaa9b4e6a11111111111111111111111111111111' +
    '00'.repeat(46),
  reply:
    '0401de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f2222222222222222222222222222' +
    '222255f4e363dfe7026dc2e2f1444878f5c14da1c4ab35e71b1e3521bcc277c18474fba9fb45b4a09a22328b11d54dbe' +
    'e14c3af35470ad215e26375eca194519ab0b',
  clientToServerKey: '98f1322622d0fbaf3c15af81896c3c83c011c8114e600fca8f35f6eba60be17f',
  serverToClientKey: '3bb58c93edee44de704b8014fb995633d4e1f8a7d730b02c69c50381af2f374f',
  sessionId: '8ba723e1b9da1900',
  dataFromClient: '058ba723e1b9da190000000000000000004c893d55c349dc92c438112b0a8f8b0760c82c',
  dataFromServer: '058ba723e1b9da190000000000000000001184fbaaa67318f090bffc43d3f2f21bc0eb57',
};

describe('the vector', () => {
  const bytes = (hex: string): Buffer => {
    return Buffer.from(hex, 'hex');
  };

  const client = ephemeralOf({
    privateHex: '77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a',
    publicHex: '8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a',
  });
  const server = ephemeralOf({
    privateHex: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb',
    publicHex: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
  });

  test('every datagram and key is the same as the second implementation computes', () => {
    // The cookie of a client at 192.0.2.1:40000, its address as the 16 bytes of the IPv4-mapped form.
    const cookie = cookieOf({
      secret: Buffer.alloc(32, 0x33),
      address: bytes('00000000000000000000ffffc0000201'),
      port: 40_000,
      random: Buffer.alloc(16, 0x11),
    });

    expect(cookieMessage({ random: Buffer.alloc(16, 0x11), cookie }).toString('hex')).toBe(
      VECTOR.cookieMessage,
    );

    const handshake = new UdpHandshake({
      serverKey,
      random: Buffer.alloc(16, 0x11),
      ephemeral: client,
    });

    expect(handshake.send.toString('hex')).toBe(VECTOR.hello0);

    handshake.receive({ datagram: bytes(VECTOR.cookieMessage) });

    expect(handshake.send.toString('hex')).toBe(VECTOR.hello);

    const answer = replyTo({
      hello: handshake.send,
      ephemeral: server,
      random: Buffer.alloc(16, 0x22),
    });

    expect(answer.datagram.toString('hex')).toBe(VECTOR.reply);
    expect(answer.keys?.clientToServer.toString('hex')).toBe(VECTOR.clientToServerKey);
    expect(answer.keys?.serverToClient.toString('hex')).toBe(VECTOR.serverToClientKey);
    expect(answer.keys?.sessionId.toString('hex')).toBe(VECTOR.sessionId);

    const done = handshake.receive({ datagram: bytes(VECTOR.reply) });
    const session = done !== undefined && 'session' in done ? done.session : undefined;

    expect(session?.seal({ plaintext: bytes('027b7d') })).toEqual({
      datagram: bytes(VECTOR.dataFromClient),
    });
    expect(session?.open({ datagram: bytes(VECTOR.dataFromServer) })).toEqual({
      counter: 0,
      plaintext: bytes('037b7d'),
    });
  });
});
