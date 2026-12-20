import { DurationUnits } from '@venizia/vulcan-okf';
import type { IDuration } from '@venizia/vulcan-okf';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses, UdpConstants, UdpPayloadTypes } from '../../transports/constants.ts';
import { TransportSenders } from '../../transports/senders.ts';
import { Shipper } from '../../transports/shipper.ts';
import type { IShipRow, TShipOutcome } from '../../transports/types.ts';
import { UdpLink } from '../../transports/udp-link.ts';
import { UdpPacker } from '../../transports/udp-packer.ts';
import { UdpSender } from '../../transports/udp-sender.ts';
import type { IUdpSenderOptions } from '../../transports/udp-sender.ts';
import { UdpWire } from '../../transports/udp-wire.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';
import { SERVER_PUBLIC } from '../helpers/udp-handshake.helper.ts';
import { UdpPeer } from '../helpers/udp-peer.helper.ts';
import type { IUdpPeerBehaviour } from '../helpers/udp-peer.helper.ts';

const FAST = {
  helloMs: 30,
  handshakeMs: 300,
  authMs: 30,
  authTries: 8,
  retransmitMs: 20,
  retransmitCapMs: 80,
  missed: 3,
  stallMs: 2000,
};

const opened: { close: () => void }[] = [];

afterAll(removeProjects);

afterEach(() => {
  const pendingOpened = opened.splice(0);

  for (const one of pendingOpened) {
    one.close();
  }
});

const start = async (
  behaviour: IUdpPeerBehaviour = {},
  changes: Partial<IUdpSenderOptions> = {},
) => {
  const peer = await UdpPeer.listen(behaviour);
  const sender = new UdpSender({
    host: '127.0.0.1',
    port: peer.port,
    family: 'ip4',
    origin: '0123456789abcdef',
    token: 'secret-token',
    serverKey: SERVER_PUBLIC.toString('base64'),
    window: 32,
    rotate: { ms: 600_000, packets: 100_000 },
    timers: FAST,
    ...changes,
  });

  opened.push(peer, sender);

  return { peer, sender };
};

const row = (seq: number, length = 10): IShipRow => {
  return {
    seq,
    line: JSON.stringify({
      id: `event-${String(seq).padStart(4, '0')}`,
      project: 'ABC',
      summary: 'x'.repeat(length),
    }),
  };
};

const rows = (from: number, count: number): IShipRow[] => {
  return Array.from({ length: count }, (_, at) => {
    return row(from + at);
  });
};

const storedAll = (peer: UdpPeer, sent: IShipRow[]): void => {
  for (const one of sent) {
    expect(peer.stored.get(one.seq)).toBe(one.line);
  }
};

const taken = (sent: IShipRow[]): TShipOutcome => {
  return {
    status: ShipStatuses.SENT,
    ackedSeq: sent.at(-1)?.seq ?? 0,
    dead: [],
  };
};

describe('a udp send', () => {
  test('whole events and a long one are stored byte for byte, over one session', async () => {
    const { peer, sender } = await start();
    const first = [...rows(1, 20), row(21, 5000), row(22)];
    const second = rows(23, 5);

    const result = await sender.send({ rows: first });
    expect(result).toEqual(taken(first));
    const result2 = await sender.send({ rows: second });
    expect(result2).toEqual(taken(second));
    storedAll(peer, [...first, ...second]);
    expect(peer.handshakes).toBe(1);
  });

  test('arrives over a path that loses one datagram in five', async () => {
    let state = 7;
    const { peer, sender } = await start({
      loses: () => {
        state = (state * 48_271) % 2_147_483_647;

        return state % 5 === 0;
      },
    });
    const sent = [...rows(1, 120), row(121, 20_000), ...rows(122, 10)];

    const result3 = await sender.send({ rows: sent });
    expect(result3).toEqual(taken(sent));
    storedAll(peer, sent);
  }, 30_000);

  test('a refused event and a line that is no object become dead letters', async () => {
    const { sender } = await start({
      refuses: (seq) => {
        return seq === 2 ? 'scope' : undefined;
      },
    });
    const bad = { seq: 4, line: 'not json' };
    const sent = [...rows(1, 3), bad];
    const outcome = await sender.send({ rows: sent });

    expect(outcome).toMatchObject({ status: ShipStatuses.SENT, ackedSeq: 4, noticeKey: 'scope' });
    expect(outcome).toHaveProperty('dead', [
      { row: bad, reason: 'bad_event' },
      { row: sent[1], reason: 'scope' },
    ]);
  });

  test('a long event the server drops once goes again and arrives', async () => {
    const { peer, sender } = await start({
      dropsAfter: (part) => {
        return part.round === 1 && part.index === 2;
      },
    });
    const sent = [row(1, 4000), row(2)];

    const result4 = await sender.send({ rows: sent });
    expect(result4).toEqual(taken(sent));
    storedAll(peer, sent);
  });

  test('a long event the server drops every time is a dead letter after five rounds', async () => {
    let rounds = 0;
    const { peer, sender } = await start({
      dropsAfter: (part) => {
        rounds = Math.max(rounds, part.round);

        return part.index === 2;
      },
    });
    const sent = [row(1, 4000), row(2)];

    const result5 = await sender.send({ rows: sent });
    expect(result5).toMatchObject({
      status: ShipStatuses.SENT,
      ackedSeq: 2,
      dead: [{ row: sent[0], reason: 'fragment_lost' }],
    });
    expect(rounds).toBe(UdpConstants.LOST_ROUNDS);
    storedAll(peer, [row(2)]);
  }, 30_000);

  test('a server that forgot the session gets a new one', async () => {
    const { peer, sender } = await start();

    await sender.send({ rows: rows(1, 3) });
    peer.forget();

    const result6 = await sender.send({ rows: rows(4, 3) });
    expect(result6).toEqual(taken(rows(4, 3)));
    expect(peer.handshakes).toBe(2);
    storedAll(peer, rows(1, 6));
  });

  test('a session past its packets is replaced, in the middle of a send too', async () => {
    const { peer, sender } = await start({}, { rotate: { ms: 600_000, packets: 10 }, window: 4 });
    const sent = [...rows(1, 100), row(101, 3000)];

    const result7 = await sender.send({ rows: sent });
    expect(result7).toEqual(taken(sent));
    expect(peer.handshakes).toBeGreaterThan(1);
    storedAll(peer, sent);
  });
});

describe('what the reviews of #1388 found', () => {
  test('the rounds a long event lost count on over a send that gave up', async () => {
    let drops = 0;
    let isMute = false;
    const { sender } = await start({
      loses: () => {
        return isMute;
      },
      dropsAfter: (part) => {
        if (part.index !== 1) {
          return false;
        }

        drops += 1;
        isMute = drops === 3;

        return true;
      },
    });
    const long = [row(1, 1500)];

    const result2 = await sender.send({ rows: long });
    expect(result2.status).toBe(ShipStatuses.RETRY);
    isMute = false;

    const result3 = await sender.send({ rows: long });
    expect(result3).toMatchObject({
      status: ShipStatuses.SENT,
      dead: [{ reason: 'fragment_lost' }],
    });
    // Five the client heard of, and the one whose answer was lost.
    expect(drops).toBeLessThanOrEqual(6);
  }, 30_000);

  test('a session left with a number never answered is not used again', async () => {
    const { peer, sender } = await start({
      dropsAfter: (part) => {
        return part.index === 1;
      },
      ignores: (part) => {
        return part.round === 5 && part.index === 3;
      },
    });

    const result4 = await sender.send({ rows: [row(1, 1500)] });
    expect(result4).toMatchObject({
      status: ShipStatuses.SENT,
      dead: [{ reason: 'fragment_lost' }],
    });
    await sender.send({ rows: rows(2, 3) });

    expect(peer.handshakes).toBe(2);
  }, 30_000);

  test('a session whose packets run out hears its answers before it is left', async () => {
    const { peer, sender } = await start({}, { rotate: { ms: 600_000, packets: 3 } });
    const sent = rows(1, 200);

    const result5 = await sender.send({ rows: sent });
    expect(result5).toEqual(taken(sent));
    storedAll(peer, sent);
  });

  test('a rotation too short for a long event ends the send, not the shipper', async () => {
    const { sender } = await start({}, { rotate: { ms: 600_000, packets: 5 }, window: 4 });

    const result6 = await sender.send({ rows: [row(1, 8000)] });
    expect(result6.status).toBe(ShipStatuses.RETRY);
  }, 30_000);

  test('an ack that names no batch on the way does not count as an answer', async () => {
    const { peer, sender } = await start({ answer: { status: 200, batch: 0 } });

    const result7 = await sender.send({ rows: rows(1, 3) });
    expect(result7.status).toBe(ShipStatuses.RETRY);
    // One batch, sent a few times in each of two sessions, and not until the stall limit.
    expect(peer.events).toBeLessThanOrEqual(8);
  }, 30_000);

  test.each<[string, NonNullable<IUdpPeerBehaviour['auth']>, object]>([
    [
      '429 with its wait',
      { status: 429, retry: { value: 5, unit: DurationUnits.SECOND } },
      { status: 'retry', retryMs: 5000 },
    ],
    [
      '500, whose wait is not read',
      { status: 500, retry: { value: 5, unit: 'second' } },
      { status: 'retry' },
    ],
    ['200 of another batch', { status: 200, batch: 3 }, { status: 'retry' }],
    ['426', { status: 426 }, { status: 'halt' }],
  ])('the token answered with %s', async (_, auth, expected) => {
    const { peer, sender } = await start({ auth });
    const result = await sender.send({ rows: rows(1, 3) });

    expect(result).toMatchObject(expected);
    expect('retryMs' in result).toBe('retryMs' in expected);
    expect(peer.events).toBe(0);
  });
});

describe('the test server runs the real session table', () => {
  // A session its token authenticated outlives the 5 s a handshake may stay pending.
  test('one session carries a send after a pause', async () => {
    const { peer, sender } = await start();

    await sender.send({ rows: rows(1, 3) });
    await Bun.sleep(5200);

    const result = await sender.send({ rows: rows(4, 3) });
    expect(result.status).toBe(ShipStatuses.SENT);
    expect(peer.handshakes).toBe(1);
  }, 30_000);
});

describe('what the socket and the window let in', () => {
  // The false cookie is answered too, and the retransmit reaches the real one.
  test('a false cookie ahead of the real one, whose HELLO is lost, does not stall the send', async () => {
    const { peer, sender } = await start({ hasFalseCookie: true, losesFirstHello: true });

    const result3 = await sender.send({ rows: rows(1, 3) });
    expect(result3).toEqual(taken(rows(1, 3)));
    expect(peer.handshakes).toBe(1);
  });

  test('nothing from another port than the server, however well sealed', async () => {
    const { sender } = await start({ hasStranger: true });

    const result = await sender.send({ rows: rows(1, 3) });
    expect(result).toEqual(taken(rows(1, 3)));
  });

  test('no datagram a second time', async () => {
    const { peer } = await start({ repeats: true });
    const opening = await UdpLink.open({
      host: '127.0.0.1',
      port: peer.port,
      family: 'ip4',
      token: 'secret-token',
      serverKey: SERVER_PUBLIC.toString('base64'),
      timers: FAST,
    });

    expect(opening).toHaveProperty('link');

    if ('link' in opening) {
      opened.push(opening.link);
      // The ack of the token came twice; the second is not read.
      const result2 = await opening.link.receive({ ms: 100 });
      expect(result2).toBeUndefined();
    }
  });
});

describe('a udp send that does not go through', () => {
  test('a wrong token halts', async () => {
    const { sender } = await start({ token: 'another' });

    const result = await sender.send({ rows: rows(1, 1) });
    expect(result).toMatchObject({ status: ShipStatuses.HALT });
  });

  test('another server key retries for good, and tells the owner from the fifth time', async () => {
    const { sender } = await start({ isImpostor: true }, { timers: { ...FAST, handshakeMs: 60 } });
    const outcomes = [];

    for (let attempt = 1; attempt <= UdpConstants.PIN_FAILURES; attempt++) {
      const result2 = await sender.send({ rows: rows(1, 1) });
      outcomes.push(result2);
    }

    expect(
      outcomes.map((one) => {
        return one.status;
      }),
    ).toEqual(Array(5).fill(ShipStatuses.RETRY));
    expect(
      outcomes.map((one) => {
        return 'notice' in one;
      }),
    ).toEqual([false, false, false, false, true]);
  });

  test('a server that answers nothing is tried again later', async () => {
    const { sender } = await start({
      loses: () => {
        return true;
      },
    });

    const result3 = await sender.send({ rows: rows(1, 1) });
    expect(result3).toMatchObject({ status: ShipStatuses.RETRY });
  });

  const FIVE_SECONDS: IDuration = { value: 5, unit: DurationUnits.SECOND };

  test.each([
    ['429', { status: 429, retry: FIVE_SECONDS }, { status: ShipStatuses.RETRY, retryMs: 5000 }],
    ['500', { status: 500 }, { status: ShipStatuses.RETRY }],
    ['401', { status: 401 }, { status: ShipStatuses.HALT }],
    ['426, in its own version', { status: 426, v: 2 }, { status: ShipStatuses.HALT }],
    ['413', { status: 413 }, { status: ShipStatuses.SPLIT, reason: 'too_big' }],
  ])('a %s to the events', async (_, answer, expected) => {
    const { sender } = await start({ answer });

    const result4 = await sender.send({ rows: rows(1, 2) });
    expect(result4).toMatchObject(expected);
  });

  test('no error text holds the token', async () => {
    const { sender } = await start({}, { host: 'no-such-host.invalid' });
    const outcome = await sender.send({ rows: rows(1, 1) });

    expect(outcome.status).toBe(ShipStatuses.RETRY);
    expect(JSON.stringify(outcome)).not.toContain('secret-token');
  });
});

describe('a udp entry of a synced project', () => {
  test('is built from config and profile: events reach the server, a lost one is a dead letter', async () => {
    const peer = await UdpPeer.listen({
      token: 'T0KEN',
      dropsAfter: (part) => {
        return part.index === 2;
      },
    });
    const tracked = {
      name: 'central',
      type: 'udp',
      use: true,
      host: '127.0.0.1',
      port: peer.port,
      family: 'ip4',
    };
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: 'ACME' }, board: { events: { hooks: { use: true }, transports: [tracked] } } })};\n`,
      },
    });
    const synced = runCli({ args: ['project', 'sync'], cwd: root, env: hermeticEnv() });

    opened.push(peer);
    expect(synced.code, synced.stderr).toBe(0);
    mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
    writeFileSync(join(root, '.agents/local/secrets/t'), 'T0KEN', { mode: 0o600 });

    const leaf = {
      type: 'udp',
      use: true,
      token: { file: '.agents/local/secrets/t' },
      sendTo: '127.0.0.1',
      serverKey: SERVER_PUBLIC.toString('base64'),
    };

    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({ schemaVersion: 1, board: { events: { transports: { central: leaf } } } }),
    );

    using store = EventStore.open({ root });

    store.append({
      project: 'ACME',
      events: [EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: 'one' })],
      transports: ActiveTransports.read({ root }),
    });
    // Longer than a datagram, so it goes in parts, which this server keeps dropping.
    store
      .database()
      .prepare('INSERT INTO event (line) VALUES (?)')
      .run(
        JSON.stringify({
          id: 'long-event-01',
          project: 'ACME',
          ts: new Date().toISOString(),
          type: 'commit',
          actor: 'a',
          summary: 'x'.repeat(3000),
        }),
      );

    const built = await TransportSenders.build({
      root,
      db: store.database(),
      name: 'central',
      origin: '0123456789abcdef',
    });

    expect(built.sender).toBeInstanceOf(UdpSender);

    const code = await Shipper.run({ root, name: 'central', ...built, clock: clock() });

    expect(code).toBe(0);
    expect([...peer.stored.values()].join()).toContain('"summary":"one"');
    expect(store.database().query('SELECT id, reason FROM ship_dead').all()).toEqual([
      { id: 'long-event-01', reason: 'fragment_lost' },
    ]);
  }, 60_000);
});

// The longest envelope there can be: the 5-round limit keeps `round` to one digit.
test('the largest part a sender can make fits a datagram', () => {
  const event = { id: 'i'.repeat(64), project: 'A'.repeat(8), summary: 'x'.repeat(65_000) };
  const { units } = UdpPacker.pack({
    rows: [{ seq: Number.MAX_SAFE_INTEGER, line: JSON.stringify(event) }],
    origin: 'f'.repeat(16),
  });
  const lengths = units.map((unit) => {
    const late =
      'part' in unit ? { part: { ...unit.part, round: UdpConstants.LOST_ROUNDS } } : unit;
    const body = UdpPacker.body({
      unit: late,
      origin: 'f'.repeat(16),
      batch: Number.MAX_SAFE_INTEGER,
    });

    return (
      UdpWire.plaintext({ type: UdpPayloadTypes.EVENTS, body }).length +
      UdpConstants.HEADER_BYTES +
      UdpConstants.TAG_BYTES
    );
  });

  expect(units.length).toBeGreaterThan(90);
  expect(Math.max(...lengths)).toBeLessThanOrEqual(UdpConstants.MAX_DATAGRAM_BYTES);
});
