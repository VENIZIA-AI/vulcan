import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { HaltFingerprint } from '../../transports/fingerprint.ts';
import { HTTPSender } from '../../transports/http-sender.ts';
import { TransportResolver } from '../../transports/resolver.ts';
import { TransportSecrets } from '../../transports/secrets.ts';
import { TransportSenders } from '../../transports/senders.ts';
import { Shipper } from '../../transports/shipper.ts';
import { ShipperSpawner } from '../../transports/spawner.ts';
import type { IShipRow } from '../../transports/types.ts';
import { certificate } from '../helpers/certificate.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';

afterAll(removeProjects);

const rowsOf = (count: number): IShipRow[] => {
  return Array.from({ length: count }, (_, index) => {
    return {
      seq: index + 1,
      line: JSON.stringify({ id: `id-${index}`, type: 'commit', summary: `s${index}` }),
    };
  });
};

const serve = (handler: (request: Request) => Response | Promise<Response>) => {
  return Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: handler });
};

/** The batch number of a request body. */
const batchOf = (body: unknown): number => {
  return RecordValue.isRecord(body) && typeof body['batch'] === 'number' ? body['batch'] : 0;
};

const ack = (body: Record<string, unknown>, init?: ResponseInit): Response => {
  return Response.json({ v: 1, status: 200, ...body }, init);
};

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
      const sender = new HTTPSender({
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
      answer: (_request, body) => {
        return ack({ batch: batchOf(body), base: batchOf(body) });
      },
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
      answer: () => {
        return ack({
          batch: 1,
          base: 1,
          rejected: [
            { seq: 2, reason: 'scope' },
            { seq: 3, reason: 'strange' },
            { seq: 99, reason: 'scope' },
          ],
        });
      },
    });

    expect(outcome).toMatchObject({ status: ShipStatuses.SENT, ackedSeq: 3, noticeKey: 'scope' });
    expect(
      outcome.status === ShipStatuses.SENT &&
        outcome.dead.map((one) => {
          return [one.row.seq, one.reason];
        }),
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
  ])('HTTP %i is %s', async (status, expected, reason) => {
    const { outcome } = await sendTo({
      answer: () => {
        return new Response('the body is never kept', { status });
      },
    });

    expect(String(outcome.status)).toBe(expected);

    if (reason !== undefined) {
      expect(outcome).toMatchObject({ reason });
    }

    expect(JSON.stringify(outcome)).not.toContain('never kept');
  });

  test('a 429 waits what Retry-After says, capped at five minutes', async () => {
    const short = await sendTo({
      answer: () => {
        return new Response('', { status: 429, headers: { 'retry-after': '7' } });
      },
    });
    const long = await sendTo({
      answer: () => {
        return new Response('', { status: 429, headers: { 'retry-after': '99999' } });
      },
    });

    expect(short.outcome).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 7000 });
    expect(long.outcome).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 300_000 });
  });

  test('an ack of another batch, or an answer that is not an ack, is a retry', async () => {
    const other = await sendTo({
      answer: () => {
        return ack({ batch: 9, base: 9 });
      },
    });
    const junk = await sendTo({
      answer: () => {
        return new Response('not json', { status: 200 });
      },
    });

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
      answer: () => {
        return new Response('', {
          status: 302,
          headers: { location: `http://127.0.0.1:${target.port}/` },
        });
      },
    });

    await target.stop(true);
    expect(outcome.status).toBe(ShipStatuses.RETRY);
    expect(reached).toBe(false);
  });

  test('batch numbers count up, an unreadable line is a dead letter without a request, and a failure never prints the token', async () => {
    const calls: number[] = [];
    const sender = new HTTPSender({
      url: 'http://127.0.0.1:1/in',
      origin: 'abc',
      timeoutMs: 5000,
      token: 'T0KEN-of-a-real-length',
      tls: {},
      fetcher: async (_url, init) => {
        calls.push(batchOf(JSON.parse(String(init?.body))));

        throw new Error('could not reach T0KEN-of-a-real-length');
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

describe('how the server is trusted', () => {
  const ok = (body: unknown) => {
    return ack({ batch: batchOf(body), base: 1 });
  };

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

    const send = (tls: { ca?: string; pins?: string[] }) => {
      return new HTTPSender({ url, origin: 'abc', timeoutMs: 5000, tls }).send({ rows: rowsOf(1) });
    };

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

    const send = (tls: { cert?: string; key?: string }) => {
      return new HTTPSender({
        url,
        origin: 'abc',
        timeoutMs: 5000,
        tls: { ca: pair.cert, ...tls },
      }).send({
        rows: rowsOf(1),
      });
    };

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
      events: Array.from({ length: 3 }, (_, index) => {
        return EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: `e${index}` });
      }),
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
    resolved: Parameters<typeof TransportSenders.stream>[0]['entry'];
  }) => {
    using store = EventStore.open({ root: opts.root });
    const made = TransportSenders.stream({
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
      answer: () => {
        return ack({ batch: 1, base: 1 });
      },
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
    const world = await setup({
      token: 'old',
      answer: () => {
        return new Response('', { status: 401 });
      },
    });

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
      answer: () => {
        return status === 401 ? new Response('', { status }) : ack({ batch: 2, base: 1 });
      },
    });

    const due = () => {
      using store = EventStore.open({ root: world.root });
      const set = ActiveTransports.read({ root: world.root });

      return ShipperSpawner.due({ root: world.root, db: store.database(), set, now: Date.now() });
    };

    const run = () => {
      return Shipper.run({
        root: world.root,
        name: 'central',
        ...built({ root: world.root, resolved: world.resolved }),
        clock: clock(),
      });
    };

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
    const world = await setup({
      token: 'x',
      answer: () => {
        return ack({ batch: 1, base: 1 });
      },
    });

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

describe('what the environment and the server cannot talk the sender into', () => {
  const listen = async (opts: { maxVersion?: 'TLSv1.2' } = {}) => {
    const pair = await certificate();
    const seen: string[] = [];
    const server = createServer(
      {
        cert: pair.cert,
        key: pair.key,
        ...(opts.maxVersion === undefined ? {} : { maxVersion: opts.maxVersion }),
      },
      (request, response) => {
        seen.push(String(request.headers.authorization));
        request.resume();
        request.on('end', () => {
          response.setHeader('content-type', 'application/json');
          response.end(JSON.stringify({ v: 1, status: 200, batch: 1, base: 1 }));
        });
      },
    );

    await new Promise<void>((done) => {
      return server.listen(0, '127.0.0.1', done);
    });

    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;

    const send = (tls: { ca?: string; pins?: string[] }) => {
      return new HTTPSender({
        url: `https://localhost:${port}/in`,
        origin: 'abc',
        timeoutMs: 5000,
        token: 'T0KEN',
        tls,
      }).send({ rows: rowsOf(1) });
    };

    return {
      pair,
      seen,
      send,
      close: () => {
        return server.close();
      },
    };
  };

  test('NODE_TLS_REJECT_UNAUTHORIZED=0 turns off neither verification nor the pin', async () => {
    const world = await listen();
    const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;

    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

    try {
      const untrusted = await world.send({});
      const wrongPin = await world.send({ ca: world.pair.cert, pins: ['0'.repeat(64)] });

      expect(untrusted.status).toBe(ShipStatuses.RETRY);
      expect(wrongPin.status).toBe(ShipStatuses.HALT);
      expect(world.seen).toEqual([]);
    } finally {
      if (before === undefined) {
        delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      } else {
        process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
      }

      world.close();
    }
  });

  test('a server that speaks TLS 1.2 only gets nothing', async () => {
    const world = await listen({ maxVersion: 'TLSv1.2' });

    try {
      const outcome = await world.send({ ca: world.pair.cert });

      expect(outcome.status).toBe(ShipStatuses.RETRY);
      expect(world.seen).toEqual([]);
    } finally {
      world.close();
    }
  });

  test('a spawned shipper gets no variable that changes how a server is trusted', () => {
    expect(
      ShipperSpawner.environment({
        env: {
          NODE_TLS_REJECT_UNAUTHORIZED: '0',
          NODE_EXTRA_CA_CERTS: '/x.pem',
          NODE_OPTIONS: '-r x',
          TOKEN: 't',
          PATH: '/bin',
        },
      }),
    ).toEqual({ TOKEN: 't', PATH: '/bin' });
  });

  test.each([new Headers(), new Headers({ 'content-length': '999999999' })])(
    'an answer longer than an ack is dropped, not held (%#)',
    async (headers) => {
      let pulled = 0;
      const sender = new HTTPSender({
        url: 'https://localhost/in',
        origin: 'abc',
        timeoutMs: 5000,
        tls: {},
        fetcher: async () => {
          return new Response(
            new ReadableStream({
              pull: (controller) => {
                pulled += 1;
                controller.enqueue(new Uint8Array(16_384).fill(32));

                if (pulled > 1000) {
                  controller.close();
                }
              },
            }),
            { headers },
          );
        },
      });
      const outcome = await sender.send({ rows: rowsOf(1) });

      expect(outcome.status).toBe(ShipStatuses.RETRY);
      expect(pulled).toBeLessThan(20);
    },
  );

  test('a Retry-After under a second waits a second', async () => {
    const sender = new HTTPSender({
      url: 'https://localhost/in',
      origin: 'abc',
      timeoutMs: 5000,
      tls: {},
      fetcher: async () => {
        return new Response('', { status: 429, headers: { 'retry-after': '0.001' } });
      },
    });
    const outcome = await sender.send({ rows: rowsOf(1) });

    expect(outcome).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 1000 });
  });
});

describe('the secret files the shipper itself refuses', () => {
  const world = (): string => {
    const root = createProject({ files: {} });

    mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
    mkdirSync(join(root, 'outside'), { recursive: true });
    writeFileSync(join(root, '.agents/local/secrets/ok'), 'T0KEN\n', { mode: 0o600 });
    writeFileSync(join(root, 'outside/token'), 'T0KEN\n', { mode: 0o600 });
    writeFileSync(join(root, '.agents/local/secrets/open'), 'T0KEN\n');
    chmodSync(join(root, '.agents/local/secrets/open'), 0o644);
    symlinkSync(join(root, 'outside'), join(root, '.agents/local/secrets/linked'));
    symlinkSync(join(root, 'outside/token'), join(root, '.agents/local/secrets/leaf'));
    symlinkSync(join(root, '.agents/local/secrets'), join(root, 'alias'));

    return root;
  };

  test('takes a closed file inside the secrets folder', () => {
    expect(
      TransportSecrets.read({ root: world(), ref: { file: '.agents/local/secrets/ok' } }),
    ).toEqual({ text: 'T0KEN' });
  });

  test.each([
    ['.agents/local/secrets/open', 'readable by other users'],
    ['.agents/local/secrets/linked/token', 'not inside'],
    ['.agents/local/secrets/leaf', 'not a regular file'],
    ['outside/token', 'not inside'],
    ['alias/ok', 'reached through a link'],
  ])('refuses %s', (file, said) => {
    const found = TransportSecrets.read({ root: world(), ref: { file } });

    expect(found).toMatchObject({ problem: expect.stringContaining(said) });
    expect(JSON.stringify(found)).not.toContain(file);
  });

  test('a certificate may be outside the folder but not behind a link', () => {
    const root = world();

    expect(TransportSecrets.file({ root, file: 'outside/token', isSecret: false })).toHaveProperty(
      'text',
    );
    expect(
      TransportSecrets.file({ root, file: '.agents/local/secrets/linked/token', isSecret: false }),
    ).toHaveProperty('problem');
  });
});

describe('an entry the shipper cannot use halts with one note', () => {
  const setup = (opts: { digest?: string } = {}) => {
    const url = 'https://localhost/in';
    const tracked = { name: 'central', type: 'http', use: true, url };
    const held = VulcanConfigSchema.parse({ events: { transports: [tracked] } }).events
      .transports[0];
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: 'ACME' }, board: { events: { transports: [tracked] } } })};\n`,
      },
    });

    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(
      join(root, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: 'ACME' },
        events: {
          log: true,
          transports: [
            {
              name: 'central',
              type: 'http',
              use: true,
              destination: url,
              host: 'localhost',
              digest:
                opts.digest ?? createHash('sha256').update(JSON.stringify(held)).digest('hex'),
            },
          ],
        },
      }),
    );
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: { events: { transports: { central: { type: 'http', use: true } } } },
      }),
    );

    return root;
  };

  const build = async (root: string) => {
    using store = EventStore.open({ root });

    const built = await TransportSenders.build({
      root,
      db: store.database(),
      name: 'central',
      origin: 'o',
    });
    const sent = await built.sender.send({ rows: [] });

    return { built, sent };
  };

  test('a config that changed since the last sync', async () => {
    const { sent } = await build(setup({ digest: 'old' }));

    expect(sent).toMatchObject({
      status: ShipStatuses.HALT,
      error: expect.stringContaining('vulcan project sync'),
    });
  });

  test('the same config as the sync saw is built', async () => {
    const { built } = await build(setup());

    expect(built.sender).toBeInstanceOf(HTTPSender);
  });

  test('a config that cannot be loaded', async () => {
    const root = setup();

    writeFileSync(join(root, '.configs/vulcan.config.mts'), 'export default {{{\n');

    const { sent } = await build(root);

    expect(sent).toMatchObject({
      status: ShipStatuses.HALT,
      error: expect.stringContaining('cannot be loaded'),
    });
  });
});

describe('halts and refusals in a running shipper', () => {
  const root = (count: number): string => {
    const made = createProject({ files: {} });

    mkdirSync(join(made, '.agents/local'), { recursive: true });
    writeFileSync(
      join(made, '.agents/local/vulcan.manifest.json'),
      JSON.stringify({
        project: { key: 'ACME' },
        events: {
          log: true,
          transports: [
            {
              name: 'central',
              type: 'http',
              use: true,
              destination: 'https://localhost/in',
              host: 'localhost',
              ca: 'ca.pem',
            },
          ],
        },
      }),
    );
    writeFileSync(
      join(made, '.agents/local/profile.json'),
      JSON.stringify({
        board: { events: { transports: { central: { type: 'http', use: true } } } },
      }),
    );

    using store = EventStore.open({ root: made });

    store.append({
      project: 'ACME',
      events: Array.from({ length: count }, (_, index) => {
        return EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: `e${index}` });
      }),
      transports: ActiveTransports.read({ root: made }),
    });

    return made;
  };

  const count = (opts: { root: string; sql: string }): number => {
    const db = new Database(join(opts.root, '.agents/local/vulz.db'), { readonly: true });

    try {
      return db.query<{ n: number }, []>(opts.sql).get()?.n ?? 0;
    } finally {
      db.close();
    }
  };

  const notes = (made: string): number => {
    return count({ root: made, sql: "SELECT count(*) AS n FROM event WHERE type = 'needs-owner'" });
  };

  test('a config that cannot be loaded writes one note and halts; the next run writes none', async () => {
    const made = root(1);

    mkdirSync(join(made, '.configs'), { recursive: true });
    writeFileSync(join(made, '.configs/vulcan.config.mts'), 'export default {{{\n');

    const run = async (): Promise<number> => {
      using store = EventStore.open({ root: made });

      const built = await TransportSenders.build({
        root: made,
        db: store.database(),
        name: 'central',
        origin: 'o',
      });
      const code = await Shipper.run({ root: made, name: 'central', ...built, clock: clock() });

      return code;
    };

    const first = await run();
    const second = await run();

    expect([first, second]).toEqual([1, 1]);
    expect(notes(made)).toBe(1);
    expect(
      count({
        root: made,
        sql: 'SELECT count(*) AS n FROM ship_cursor WHERE halted_fingerprint IS NOT NULL',
      }),
    ).toBe(1);
  });

  const add = (made: string, total: number): void => {
    using store = EventStore.open({ root: made });

    store.append({
      project: 'ACME',
      events: Array.from({ length: total }, (_, index) => {
        return EventLog.build({
          type: 'commit',
          actor: 'a',
          source: 'cli',
          summary: `more${index}`,
        });
      }),
      transports: ActiveTransports.read({ root: made }),
    });
  };

  /** One shipper run against a server that refuses, or takes, every request. */
  const ship = async (opts: { root: string; isTaken?: boolean }): Promise<number> => {
    const code = await Shipper.run({
      root: opts.root,
      name: 'central',
      sender: {
        send: async ({ rows }) => {
          return opts.isTaken === true
            ? { status: ShipStatuses.SENT, ackedSeq: rows.at(-1)?.seq ?? 0, dead: [] }
            : { status: ShipStatuses.SPLIT, error: 'HTTP 400', reason: 'bad_event' };
        },
      },
      clock: clock(),
    });

    return code;
  };

  const dead = (made: string): number => {
    return count({ root: made, sql: 'SELECT count(*) AS n FROM ship_dead' });
  };

  test('the refused events are counted across shipper runs, so each new shipper does not drain ten more', async () => {
    const made = root(6);
    const first = await ship({ root: made });

    expect(first).toBe(0);
    expect(dead(made)).toBe(6);

    add(made, 20);

    const second = await ship({ root: made });

    expect(second).toBe(1);
    expect(dead(made)).toBe(10);
  });

  test('a batch the server takes starts the count again', async () => {
    const made = root(6);

    await ship({ root: made });
    add(made, 1);
    await ship({ root: made, isTaken: true });
    add(made, 8);

    const last = await ship({ root: made });

    expect(last).toBe(0);
    expect(dead(made)).toBe(14);
  });

  test('a server that refuses everything halts after ten events instead of draining the log', async () => {
    const made = root(60);
    const result = await Shipper.run({
      root: made,
      name: 'central',
      sender: {
        send: async () => {
          return { status: ShipStatuses.SPLIT, error: 'HTTP 400', reason: 'bad_event' };
        },
      },
      clock: clock(),
    });

    expect(result).toBe(1);
    expect(count({ root: made, sql: 'SELECT count(*) AS n FROM ship_dead' })).toBe(10);
    expect(notes(made)).toBe(1);
  });

  test('two environments that see two tokens halt in turn, and each is said once', async () => {
    const made = root(1);

    writeFileSync(
      join(made, '.agents/local/profile.json'),
      JSON.stringify({
        board: {
          events: {
            transports: {
              central: {
                type: 'http',
                use: true,
                token: { use: true, secret: { env: 'VULCAN_TEST_TOKEN' }, sendTo: 'localhost' },
              },
            },
          },
        },
      }),
    );

    try {
      for (const value of ['one', 'two', 'one', 'two']) {
        process.env.VULCAN_TEST_TOKEN = value;

        let fingerprint: string;

        {
          using store = EventStore.open({ root: made });

          fingerprint = HaltFingerprint.of({ root: made, db: store.database(), name: 'central' });
        }

        const result = await Shipper.run({
          root: made,
          name: 'central',
          fingerprint,
          sender: {
            send: async () => {
              return { status: ShipStatuses.HALT, error: 'refused' };
            },
          },
          clock: clock(),
        });

        expect(result).toBe(1);
      }
    } finally {
      delete process.env.VULCAN_TEST_TOKEN;
    }

    expect(notes(made)).toBe(2);
  });

  test('replacing the CA file ends a halt', () => {
    const made = root(1);

    const print = (): string => {
      using store = EventStore.open({ root: made });

      return HaltFingerprint.of({ root: made, db: store.database(), name: 'central' });
    };

    writeFileSync(join(made, 'ca.pem'), 'one');

    const first = print();

    writeFileSync(join(made, 'ca.pem'), 'two');

    expect(print()).not.toBe(first);
  });
});

describe('the digest of a real sync', () => {
  test('is the digest the shipper computes from the config, so a synced entry is built', async () => {
    const tracked = {
      name: 'central',
      type: 'http',
      use: true,
      url: 'https://localhost/in?b=2&a=1',
      tls: { pins: ['a'.repeat(64)] },
      allocate: { use: true },
    };
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: 'ACME' }, board: { events: { hooks: { use: true }, transports: [tracked] } } })};\n`,
      },
    });
    const synced = runCli({ args: ['project', 'sync'], cwd: root, env: hermeticEnv() });

    expect(synced.code, synced.stderr).toBe(0);
    mkdirSync(join(root, '.agents/local'), { recursive: true });
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: { events: { transports: { central: { type: 'http', use: true } } } },
      }),
    );

    using store = EventStore.open({ root });

    const built = await TransportSenders.build({
      root,
      db: store.database(),
      name: 'central',
      origin: 'o',
    });

    expect(built.sender).toBeInstanceOf(HTTPSender);
  });
});

describe('local TLS files that cannot be used', () => {
  const made = async (opts: {
    files: Record<string, string>;
    tls?: { ca: { file: string } };
    mtls?: boolean;
  }) => {
    const root = createProject({ files: {} });
    const secrets = join(root, '.agents/local/secrets');

    mkdirSync(secrets, { recursive: true });

    const fileEntries = Object.entries(opts.files);

    for (const [name, text] of fileEntries) {
      writeFileSync(join(secrets, name), text, { mode: 0o600 });
    }

    const local = {
      central: {
        type: 'http',
        use: true,
        ...(opts.mtls === true
          ? {
              mtls: {
                use: true,
                certificate: { file: '.agents/local/secrets/c.pem' },
                key: { file: '.agents/local/secrets/k.pem' },
                sendTo: 'localhost',
              },
            }
          : {}),
      },
    };
    const entry = TransportResolver.resolve({
      tracked: VulcanConfigSchema.parse({
        events: {
          transports: [
            {
              name: 'central',
              type: 'http',
              use: true,
              url: 'https://localhost/in',
              ...(opts.tls === undefined ? {} : { tls: opts.tls }),
            },
          ],
        },
      }).events.transports,
      local,
    }).entries[0];

    using store = EventStore.open({ root });

    const built =
      entry === undefined
        ? undefined
        : TransportSenders.stream({ root, db: store.database(), entry, origin: 'o' });
    const sent = await built?.sender.send({ rows: [] });

    return sent;
  };

  const halted = (said: string) => {
    return {
      status: ShipStatuses.HALT,
      error: expect.stringContaining(said),
    };
  };

  test('a CA that is no certificate', async () => {
    const sent = await made({
      files: { 'ca.pem': 'garbage' },
      tls: { ca: { file: '.agents/local/secrets/ca.pem' } },
    });

    expect(sent).toMatchObject(halted('is not a PEM certificate'));
  });

  test('a key that is no key, and a key of another certificate', async () => {
    const first = await certificate();
    const other = await certificate();
    const garbage = await made({ files: { 'c.pem': first.cert, 'k.pem': 'garbage' }, mtls: true });
    const wrong = await made({ files: { 'c.pem': first.cert, 'k.pem': other.key }, mtls: true });

    expect(garbage).toMatchObject(halted('belongs together'));
    expect(wrong).toMatchObject(halted('belongs together'));
  });
});
