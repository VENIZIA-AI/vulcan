import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { HttpSender } from '../../transports/http-sender.ts';
import { TransportResolver } from '../../transports/resolver.ts';
import { TransportSenders } from '../../transports/senders.ts';
import { Shipper } from '../../transports/shipper.ts';
import { ShipperSpawner } from '../../transports/spawner.ts';
import type { IShipRow } from '../../transports/types.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const rowsOf = (count: number): IShipRow[] =>
  Array.from({ length: count }, (_, index) => ({
    seq: index + 1,
    line: JSON.stringify({ id: `id-${index}`, type: 'commit', summary: `s${index}` }),
  }));

const serve = (handler: (request: Request) => Response | Promise<Response>) =>
  Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: handler });

/** The batch number of a request body. */
const batchOf = (body: unknown): number =>
  RecordValue.isRecord(body) && typeof body['batch'] === 'number' ? body['batch'] : 0;

const ack = (body: Record<string, unknown>, init?: ResponseInit): Response =>
  Response.json({ v: 1, status: 200, ...body }, init);

describe('the http sender answers every status of the contract', () => {
  const sendTo = async (opts: {
    answer: (request: Request, body: unknown) => Response;
    rows?: IShipRow[];
    token?: string;
  }) => {
    const seen: { auth: string | null; body: unknown }[] = [];
    const server = serve(async (request) => {
      const body: unknown = await request.json();

      seen.push({ auth: request.headers.get('authorization'), body });

      return opts.answer(request, body);
    });

    try {
      const sender = new HttpSender({
        url: `http://127.0.0.1:${server.port}/in`,
        origin: 'abc',
        timeoutMs: 5000,
        tls: {},
        ...(opts.token === undefined ? {} : { token: opts.token }),
      });

      const result = await sender.send({ rows: opts.rows ?? rowsOf(3) });

      return { outcome: result, seen, sender };
    } finally {
      await server.stop(true);
    }
  };

  test('a 200 ack takes the batch; the request carries the token, the origin, a batch number and the events with their seq', async () => {
    const { outcome, seen } = await sendTo({
      token: 'T0KEN',
      answer: (_request, body) => ack({ batch: batchOf(body), base: batchOf(body) }),
    });

    expect(outcome).toEqual({ status: ShipStatuses.SENT, ackedSeq: 3, dead: [] });
    expect(seen[0]?.auth).toBe('Bearer T0KEN');
    expect(seen[0]?.body).toMatchObject({
      v: 1,
      origin: 'abc',
      batch: 1,
      events: [{ seq: 1 }, { seq: 2 }, { seq: 3 }],
    });
  });

  test('rejected events become dead letters with their reason, an unknown reason is bad_event, and a scope one raises a notice once for good', async () => {
    const { outcome } = await sendTo({
      answer: () =>
        ack({
          batch: 1,
          base: 1,
          rejected: [
            { seq: 2, reason: 'scope' },
            { seq: 3, reason: 'strange' },
            { seq: 99, reason: 'scope' },
          ],
        }),
    });

    expect(outcome).toMatchObject({ status: ShipStatuses.SENT, ackedSeq: 3, noticeKey: 'scope' });
    expect(
      outcome.status === ShipStatuses.SENT && outcome.dead.map((one) => [one.row.seq, one.reason]),
    ).toEqual([
      [2, 'scope'],
      [3, 'bad_event'],
    ]);
  });

  test.each([
    [400, ShipStatuses.SPLIT, 'bad_event'],
    [413, ShipStatuses.SPLIT, 'too_big'],
    [401, ShipStatuses.HALT, undefined],
    [403, ShipStatuses.HALT, undefined],
    [426, ShipStatuses.HALT, undefined],
    [500, ShipStatuses.RETRY, undefined],
    [503, ShipStatuses.RETRY, undefined],
    [404, ShipStatuses.RETRY, undefined],
  ])('HTTP %i is %s', async (status, kind, reason) => {
    const { outcome } = await sendTo({
      answer: () => new Response('the body is never kept', { status }),
    });

    expect(String(outcome.status)).toBe(kind);

    if (reason !== undefined) {
      expect(outcome).toMatchObject({ reason });
    }

    expect(JSON.stringify(outcome)).not.toContain('never kept');
  });

  test('a 429 waits what Retry-After says, capped at five minutes', async () => {
    const short = await sendTo({
      answer: () => new Response('', { status: 429, headers: { 'retry-after': '7' } }),
    });
    const long = await sendTo({
      answer: () => new Response('', { status: 429, headers: { 'retry-after': '99999' } }),
    });

    expect(short.outcome).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 7000 });
    expect(long.outcome).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 300_000 });
  });

  test('an ack of another batch, or an answer that is not an ack, is a retry', async () => {
    const other = await sendTo({ answer: () => ack({ batch: 9, base: 9 }) });
    const junk = await sendTo({ answer: () => new Response('not json', { status: 200 }) });

    expect(other.outcome.status).toBe(ShipStatuses.RETRY);
    expect(junk.outcome.status).toBe(ShipStatuses.RETRY);
  });

  test('a redirect is not followed: the token never goes to another host', async () => {
    let reached = false;
    const target = serve(() => {
      reached = true;

      return ack({ batch: 1, base: 1 });
    });
    const { outcome } = await sendTo({
      token: 'T0KEN',
      answer: () =>
        new Response('', {
          status: 302,
          headers: { location: `http://127.0.0.1:${target.port}/` },
        }),
    });

    await target.stop(true);
    expect(outcome.status).toBe(ShipStatuses.RETRY);
    expect(reached).toBe(false);
  });

  test('batch numbers count up, an unreadable line is a dead letter without a request, and a failure never prints the token', async () => {
    const calls: number[] = [];
    const sender = new HttpSender({
      url: 'http://127.0.0.1:1/in',
      origin: 'abc',
      timeoutMs: 5000,
      token: 'T0KEN',
      tls: {},
      fetcher: async (_url, init) => {
        calls.push(batchOf(JSON.parse(String(init?.body))));

        throw new Error('could not reach T0KEN');
      },
    });
    const first = await sender.send({ rows: rowsOf(1) });

    await sender.send({ rows: rowsOf(1) });
    expect(calls).toEqual([1, 2]);
    expect(first).toMatchObject({ status: ShipStatuses.RETRY, error: 'could not reach [token]' });

    const bad = await sender.send({ rows: [{ seq: 5, line: '{ not json' }] });

    expect(bad).toMatchObject({ status: ShipStatuses.SENT, ackedSeq: 5 });
    expect(calls).toEqual([1, 2]);
  });
});

const certificate = async (): Promise<{ dir: string; cert: string; key: string; pin: string }> => {
  const dir = createProject({ files: {} });
  const run = Bun.spawnSync([
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'ec',
    '-pkeyopt',
    'ec_paramgen_curve:prime256v1',
    '-nodes',
    '-keyout',
    join(dir, 'k.pem'),
    '-out',
    join(dir, 'c.pem'),
    '-days',
    '2',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ]);

  if (run.exitCode !== 0) {
    throw new Error('openssl is needed for the tls tests');
  }

  const cert = readFileSync(join(dir, 'c.pem'), 'utf8');

  return {
    dir,
    cert,
    key: readFileSync(join(dir, 'k.pem'), 'utf8'),
    pin: HttpSender.pinOf({ raw: new X509Certificate(cert).raw }),
  };
};

describe('how the server is trusted', () => {
  const ok = (body: unknown) => ack({ batch: batchOf(body), base: 1 });

  test('a CA file trusts a self-signed server, no CA does not, and a pin has to match as well', async () => {
    const pair = await certificate();
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      tls: { cert: pair.cert, key: pair.key },
      fetch: async (request) => {
        const body: unknown = await request.json();

        return ok(body);
      },
    });
    const url = `https://localhost:${server.port}/in`;
    const send = (tls: { ca?: string; pins?: string[] }) =>
      new HttpSender({ url, origin: 'abc', timeoutMs: 5000, tls }).send({ rows: rowsOf(1) });

    try {
      const untrusted = await send({});
      expect(untrusted.status).toBe(ShipStatuses.RETRY);
      const withCa = await send({ ca: pair.cert });
      expect(withCa.status).toBe(ShipStatuses.SENT);
      const pinned = await send({ ca: pair.cert, pins: [pair.pin] });
      expect(pinned.status).toBe(ShipStatuses.SENT);
      const secondPin = await send({ ca: pair.cert, pins: ['0'.repeat(64), pair.pin] });
      expect(secondPin.status).toBe(ShipStatuses.SENT);
      const wrongPin = await send({ ca: pair.cert, pins: ['0'.repeat(64)] });
      expect(wrongPin).toMatchObject({
        status: ShipStatuses.HALT,
        error: expect.stringContaining('pins'),
      });
    } finally {
      await server.stop(true);
    }
  });

  test('a server that asks for a client certificate gets one only when mtls is given', async () => {
    const pair = await certificate();
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      tls: {
        cert: pair.cert,
        key: pair.key,
        ca: pair.cert,
        requestCert: true,
        rejectUnauthorized: true,
      },
      fetch: async (request) => {
        const body: unknown = await request.json();

        return ok(body);
      },
    });
    const url = `https://localhost:${server.port}/in`;
    const send = (tls: { cert?: string; key?: string }) =>
      new HttpSender({ url, origin: 'abc', timeoutMs: 5000, tls: { ca: pair.cert, ...tls } }).send({
        rows: rowsOf(1),
      });

    try {
      const without = await send({});
      expect(without.status).toBe(ShipStatuses.RETRY);
      const withClient = await send({ cert: pair.cert, key: pair.key });
      expect(withClient.status).toBe(ShipStatuses.SENT);
    } finally {
      await server.stop(true);
    }
  });
});

describe('a shipper that sends to an http entry of the config', () => {
  const setup = async (opts: { token: string; answer: (request: Request) => Response }) => {
    const pair = await certificate();
    const seen: { auth: string | null; events: number }[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      tls: { cert: pair.cert, key: pair.key },
      fetch: async (request) => {
        const body: unknown = await request.json();
        const events =
          RecordValue.isRecord(body) && Array.isArray(body['events']) ? body['events'] : [];

        seen.push({ auth: request.headers.get('authorization'), events: events.length });

        return opts.answer(request);
      },
    });
    const root = createProject({ files: {} });
    const url = `https://localhost:${server.port}/in`;
    const href = new URL(url).href;

    mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
    mkdirSync(join(root, '.configs'), { recursive: true });
    writeFileSync(join(root, '.configs/ca.pem'), pair.cert);
    writeFileSync(join(root, '.agents/local/secrets/central.token'), opts.token);
    chmodSync(join(root, '.agents/local/secrets/central.token'), 0o600);

    const tracked = [
      { name: 'central', type: 'http', use: true, url, tls: { ca: { file: '.configs/ca.pem' } } },
    ];
    const local = {
      central: {
        type: 'http',
        use: true,
        token: {
          use: true,
          secret: { file: '.agents/local/secrets/central.token' },
          sendTo: 'localhost',
        },
      },
    };

    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: 'ACME' },
        events: {
          log: true,
          transports: [
            { name: 'central', type: 'http', use: true, destination: href, host: 'localhost' },
          ],
        },
      }),
    );
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({ board: { events: { transports: local } } }),
    );

    using store = EventStore.open({ root });

    store.append({
      project: 'ACME',
      events: Array.from({ length: 3 }, (_, index) =>
        EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: `e${index}` }),
      ),
      transports: ActiveTransports.read({ root }),
    });

    const resolved = TransportResolver.resolve({
      tracked: VulcanConfigSchema.parse({ events: { transports: tracked } }).events.transports,
      local,
    }).entries[0];

    if (resolved === undefined) {
      throw new Error('no entry');
    }

    return { root, server, seen, resolved, tracked, local };
  };

  const built = (opts: {
    root: string;
    resolved: Parameters<typeof TransportSenders.http>[0]['entry'];
  }) => {
    using store = EventStore.open({ root: opts.root });
    const made = TransportSenders.http({
      root: opts.root,
      db: store.database(),
      entry: opts.resolved,
      origin: 'o',
    });

    if (made === undefined) {
      throw new Error('no sender');
    }

    return made;
  };

  const cursor = (root: string) => {
    const db = new Database(join(root, '.agents/local/vulz.db'), { readonly: true });

    try {
      return db
        .query<{ acked: number; halted: string | null }, []>(
          "SELECT acked_seq AS acked, halted_fingerprint AS halted FROM ship_cursor WHERE transport = 'central'",
        )
        .get();
    } finally {
      db.close();
    }
  };

  test('sends with the token from the secret file, moves the cursor, and leaves when idle', async () => {
    const world = await setup({
      token: 'file-token\n',
      answer: () => ack({ batch: 1, base: 1 }),
    });

    try {
      const result = await Shipper.run({
        root: world.root,
        name: 'central',
        ...built({ root: world.root, resolved: world.resolved }),
        clock: clock(),
      });

      expect(result).toBe(0);
      expect(world.seen[0]).toEqual({ auth: 'Bearer file-token', events: expect.any(Number) });
      expect(cursor(world.root)?.acked).toBeGreaterThanOrEqual(3);
    } finally {
      await world.server.stop(true);
    }
  });

  test('a 401 halts with the fingerprint of the entry; a replaced secret changes it, another entry does not', async () => {
    const world = await setup({ token: 'old', answer: () => new Response('', { status: 401 }) });

    try {
      const first = built({ root: world.root, resolved: world.resolved });
      const result = await Shipper.run({
        root: world.root,
        name: 'central',
        ...first,
        clock: clock(),
      });

      expect(result).toBe(1);
      expect(cursor(world.root)?.halted).toBe(first.fingerprint);
      expect(built({ root: world.root, resolved: world.resolved }).fingerprint).toBe(
        first.fingerprint,
      );

      writeFileSync(join(world.root, '.agents/local/secrets/central.token'), 'a longer new token');
      expect(built({ root: world.root, resolved: world.resolved }).fingerprint).not.toBe(
        first.fingerprint,
      );
    } finally {
      await world.server.stop(true);
    }
  });

  test('a halt holds while nothing changed; a replaced token ends it, and the next shipper sends', async () => {
    let status = 401;
    const world = await setup({
      token: 'old',
      answer: () => (status === 401 ? new Response('', { status }) : ack({ batch: 2, base: 1 })),
    });

    const due = () => {
      using store = EventStore.open({ root: world.root });
      const set = ActiveTransports.read({ root: world.root });

      return ShipperSpawner.due({ root: world.root, db: store.database(), set, now: Date.now() });
    };

    const run = () =>
      Shipper.run({
        root: world.root,
        name: 'central',
        ...built({ root: world.root, resolved: world.resolved }),
        clock: clock(),
      });

    try {
      const halted = await run();

      expect(halted).toBe(1);
      expect(due()).toEqual([]);

      const again = await run();

      expect(again).toBe(1);
      expect(world.seen).toHaveLength(1);

      status = 200;
      writeFileSync(join(world.root, '.agents/local/secrets/central.token'), 'a longer new token');
      expect(due()).toEqual(['central']);

      await run();
      expect(world.seen[1]?.auth).toBe('Bearer a longer new token');
      expect(cursor(world.root)?.halted).toBeNull();
    } finally {
      await world.server.stop(true);
    }
  });

  test('a secret that cannot be read halts instead of sending without it', async () => {
    const world = await setup({ token: 'x', answer: () => ack({ batch: 1, base: 1 }) });

    try {
      writeFileSync(join(world.root, '.agents/local/secrets/central.token'), '');

      const result = await Shipper.run({
        root: world.root,
        name: 'central',
        ...built({ root: world.root, resolved: world.resolved }),
        clock: clock(),
      });

      expect(result).toBe(1);
      expect(world.seen).toEqual([]);
      expect(cursor(world.root)?.halted).not.toBeNull();
    } finally {
      await world.server.stop(true);
    }
  });
});
