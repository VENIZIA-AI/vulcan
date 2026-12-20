import { describe, expect, test } from 'bun:test';
import { UdpAdmission, UdpCookies, UdpSessionTable } from '../../ingest/index.ts';
import { UdpHandshake } from '../../transports/udp-handshake.ts';
import { UdpKeys } from '../../transports/udp-keys.ts';
import { UdpWire } from '../../transports/udp-wire.ts';
import {
  cookieOf,
  ephemeralOf,
  replyTo,
  SERVER_PUBLIC,
  serverSigningKey,
} from '../helpers/udp-handshake.helper.ts';

const SOURCE = { address: Buffer.from('00000000000000000000ffffc0000201', 'hex'), port: 40_000 };

const admission = (changes: Partial<ConstructorParameters<typeof UdpAdmission>[0]> = {}) => {
  const sessions = new UdpSessionTable();

  return {
    sessions,
    door: new UdpAdmission({
      signingKey: serverSigningKey(),
      serverKey: SERVER_PUBLIC,
      sessions,
      ...changes,
    }),
  };
};

/** A HELLO with the cookie the door gave this source. */
const helloAt = (door: UdpAdmission, source = SOURCE, mark = 1, now = 0): Buffer => {
  const random = Buffer.alloc(16, mark);
  const answer = door.receive({ datagram: UdpWire.hello0({ random }), source, now });
  const cookie = UdpWire.cookieOf({ datagram: answer ?? Buffer.alloc(0), random });

  return UdpWire.hello({
    cookie: cookie ?? Buffer.alloc(32),
    ephemeral: UdpKeys.ephemeral().publicKey,
    random,
  });
};

describe('the cookie', () => {
  // The vector of amendment A9.
  test('is the HMAC of the source and the random', () => {
    const secret = Buffer.alloc(32, 0x33);
    const random = Buffer.alloc(16, 0x11);
    const made = new UdpCookies({ secret, now: 0 }).make({ source: SOURCE, random, now: 0 });

    expect(made.toString('hex')).toBe(
      '5732f636deba6fb74360543f98f5da862bd0e019f3bd092a68fa0eacf5e269b3',
    );
    expect(made).toEqual(cookieOf({ secret, ...SOURCE, random }));
  });

  test('holds for the secret it was made with and the one before, for no other source', () => {
    const cookies = new UdpCookies({ now: 0 });
    const random = Buffer.alloc(16, 1);
    const cookie = cookies.make({ source: SOURCE, random, now: 0 });

    const holds = (now: number, source = SOURCE) => {
      return cookies.isValid({ cookie, source, random, now });
    };

    expect(holds(59_999)).toBe(true);
    expect(holds(60_000)).toBe(true);
    expect(holds(60_000, { ...SOURCE, port: 40_001 })).toBe(false);
    expect(holds(120_000)).toBe(false);
  });
});

describe('what a listener hands over', () => {
  test('an address that is not 16 bytes, or a server key that is not 32, is a fault of the listener', () => {
    const { door } = admission();
    const short = { address: Buffer.from([127, 0, 0, 1]), port: 1 };
    const datagram = UdpWire.hello0({ random: Buffer.alloc(16, 1) });

    expect(() => {
      return door.receive({ datagram, source: short, now: 0 });
    }).toThrow('16 bytes');
    expect(() => {
      return admission({ serverKey: Buffer.alloc(44) });
    }).toThrow('32 bytes');
  });
});

describe('what comes before a session', () => {
  test('a client of the protocol gets a session whose two ends read each other', () => {
    const { door, sessions } = admission();
    const client = new UdpHandshake({ serverKey: SERVER_PUBLIC.toString('base64') });
    const cookie = door.receive({ datagram: client.send, source: SOURCE, now: 0 });
    const hello = client.receive({ datagram: cookie ?? Buffer.alloc(0) });

    expect(hello !== undefined && 'answer' in hello).toBe(true);

    const reply = door.receive({ datagram: client.send, source: SOURCE, now: 0 });
    const made = client.receive({ datagram: reply ?? Buffer.alloc(0) });

    expect(made !== undefined && 'session' in made).toBe(true);

    if (made === undefined || !('session' in made)) {
      return;
    }

    const sealed = made.session.seal({ plaintext: Buffer.from('to the server') });
    const datagram = 'datagram' in sealed ? sealed.datagram : Buffer.alloc(0);
    const server = sessions.find({ sessionId: datagram.subarray(1, 9), now: 0 });

    expect(server?.session.open({ datagram })?.plaintext.toString()).toBe('to the server');
  });

  // Against the second implementation of the REPLY, from the same fixed values.
  test('the REPLY is the bytes the protocol says', () => {
    const ephemeral = ephemeralOf({
      privateHex: '5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb',
      publicHex: 'de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f',
    });
    const random = Buffer.alloc(16, 0x22);
    const { door } = admission({ fixed: { ephemeral, random } });
    const hello = helloAt(door);

    expect(door.receive({ datagram: hello, source: SOURCE, now: 0 })).toEqual(
      replyTo({ hello, ephemeral, random }).datagram,
    );
  });

  test('drops a HELLO0 or HELLO that is short, padded with more than zeros, or of another version', () => {
    const { door } = admission();
    const good = UdpWire.hello0({ random: Buffer.alloc(16, 1) });
    const dirty = Buffer.from(good);
    const other = Buffer.from(good);

    dirty[127] = 1;
    other[1] = 2;

    const badDatagrams = [good.subarray(0, 127), dirty, other];

    for (const datagram of badDatagrams) {
      expect(door.receive({ datagram, source: SOURCE, now: 0 })).toBeUndefined();
    }
  });

  test('a cookie of another source buys nothing', () => {
    const { door } = admission();
    const hello = helloAt(door);

    expect(
      door.receive({ datagram: hello, source: { ...SOURCE, port: 40_001 }, now: 0 }),
    ).toBeUndefined();
  });

  test('five handshakes a source and then one a second; a repeat costs none', () => {
    const { door } = admission();
    const hellos = Array.from({ length: 7 }, (_, at) => {
      return helloAt(door, SOURCE, at + 1);
    });

    const say = (at: number, now = 0) => {
      return door.receive({ datagram: hellos[at] ?? Buffer.alloc(0), source: SOURCE, now });
    };

    for (let again = 0; again < 20; again++) {
      expect(say(0)).toBeDefined();
    }

    expect(
      [1, 2, 3, 4].every((at) => {
        return say(at) !== undefined;
      }),
    ).toBe(true);
    expect(say(5)).toBeUndefined();
    expect(say(5, 1000)).toBeDefined();
    expect(say(6, 1000)).toBeUndefined();
  });

  test('128 handshakes a second in all', () => {
    const { door } = admission();
    let answered = 0;

    for (let host = 0; host < 130; host++) {
      const source = { address: Buffer.from(SOURCE.address), port: SOURCE.port };

      source.address[15] = host;

      if (door.receive({ datagram: helloAt(door, source), source, now: 0 }) !== undefined) {
        answered += 1;
      }
    }

    expect(answered).toBe(128);
  });
});
