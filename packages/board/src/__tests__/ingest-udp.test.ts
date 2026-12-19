import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { createSocket, Socket } from 'node:dgram';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { UdpConstants } from '../../../cli/src/transports/constants.ts';
import { UdpWire } from '../../../cli/src/transports/udp-wire.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';
import { IngestUdp } from '../ingest/udp.ts';
import {
  A,
  B,
  bound,
  cleanUp,
  heard,
  listen,
  long,
  relay,
  row,
  sender,
} from './ingest-udp.helper.ts';

afterAll(removeProjects);

afterEach(cleanUp);

describe('a batch over udp', () => {
  test('is stored and acknowledged, an event outside the token refused in the ack', async () => {
    const server = await listen();

    const sent = await sender(server).send({ rows: [row(1), row(2, { project: 'OTHER' })] });

    expect(sent).toMatchObject({ status: 'sent', ackedSeq: 2 });
    expect(
      'dead' in sent
        ? sent.dead.map((one) => {
            return one.row.seq;
          })
        : [],
    ).toEqual([2]);
    expect(server.stored()).toBe(1);
  });

  test('stores an event longer than a datagram', async () => {
    const server = await listen();

    const sent = await sender(server).send({ rows: [long(1)] });

    expect(sent).toMatchObject({ status: 'sent', ackedSeq: 1 });
    expect(server.stored()).toBe(1);
  });

  test('halts a client with a token the server does not have, and stores nothing', async () => {
    const server = await listen();

    const sent = await sender({ ...server, token: 'nope' }).send({ rows: [row(1)] });

    expect(sent.status).toBe('halt');
    expect(server.stored()).toBe(0);
  });

  test('stops at the batch after a token is revoked', async () => {
    const server = await listen();
    const client = sender(server);

    await client.send({ rows: [row(1)] });
    IngestTokens.revoke({ db: server.db, id: server.id });

    const sent = await client.send({ rows: [row(2)] });

    expect(sent.status).toBe('halt');
    expect(server.stored()).toBe(1);
  });

  test('halts the second copy of a project that uses one token', async () => {
    const server = await listen();

    await sender(server).send({ rows: [row(1)] });

    const sent = await sender({ ...server, origin: B }).send({ rows: [row(2)] });

    expect(sent.status).toBe('halt');
    expect(server.stored()).toBe(1);
  });

  test('asks for a wait past the share of the day', async () => {
    const server = await listen({ quotaBytes: 10 });

    const sent = await sender(server).send({ rows: [row(1)] });

    expect(sent).toMatchObject({ status: 'retry' });
    expect('retryMs' in sent ? sent.retryMs : 0).toBeGreaterThan(0);
  });

  test.each([
    ['a short event', row],
    ['a long one', long],
  ])(
    'is to be sent again when %s names a number its copy was moved from, and is stored under the new one',
    async (_, made) => {
      const server = await listen();
      const client = sender(server);

      IngestNumbers.register({ db: server.db, project: 'ACME', origin: B, numbers: [1] });
      IngestNumbers.register({ db: server.db, project: 'ACME', origin: A, numbers: [1] });

      const behind = await client.send({ rows: [made(1, { flowId: 'VULZ-ACME-1' })] });
      const renamed = await client.send({ rows: [made(1, { flowId: 'VULZ-ACME-2' })] });

      expect(behind).toMatchObject({ status: 'retry', error: 'status 409' });
      expect(renamed).toMatchObject({ status: 'sent', ackedSeq: 1 });
      expect(server.stored()).toBe(1);
    },
  );

  test.each([
    ['a short event', row],
    ['a long one', long],
  ])(
    'is to be sent again when the database cannot take %s, and the server stays up',
    async (_, made) => {
      const server = await listen();
      const client = sender(server);
      const said = spyOn(process.stderr, 'write').mockImplementation(() => {
        return true;
      });

      server.db.run('ALTER TABLE event RENAME TO away');

      const failed = await client.send({ rows: [made(1)] });

      server.db.run('ALTER TABLE away RENAME TO event');

      const sent = await client.send({ rows: [made(1)] });

      said.mockRestore();
      expect(failed).toMatchObject({ status: 'retry', error: 'status 500' });
      expect(sent).toMatchObject({ status: 'sent', ackedSeq: 1 });
      expect(server.stored()).toBe(1);
    },
  );
});

describe('what a udp server says to anyone', () => {
  test('nothing to a datagram it cannot open, and nothing to one it has had', async () => {
    const server = await listen();
    const through = await relay(server);

    await sender({ ...server, port: through.port }).send({ rows: [row(1)] });

    const data = through.sent.filter((datagram) => {
      return datagram[0] === 5;
    });
    const unknown = Buffer.from(data[0] ?? []);

    unknown.writeUInt32BE(0, 1);

    const answers = await heard({
      port: server.port,
      datagrams: [...data, unknown, Buffer.from('hello'), Buffer.alloc(1300, 5), Buffer.alloc(0)],
    });

    expect(data.length).toBeGreaterThan(1);
    expect(answers).toBe(0);
  });

  test('a cookie no longer than what asked for it', async () => {
    const server = await listen();
    const through = await relay(server);

    await sender({ ...server, port: through.port }).send({ rows: [row(1)] });

    const [first = Buffer.alloc(0)] = through.sent;
    const socket = await bound();
    const answered = Promise.withResolvers<Buffer>();

    socket.on('message', (datagram) => {
      return answered.resolve(datagram);
    });
    socket.send(first, server.port, '127.0.0.1');

    const cookie = await answered.promise;
    expect(cookie.length).toBeLessThanOrEqual(first.length);
  });
});

describe('the socket of a udp server', () => {
  test('a listener closed while it starts resolves, with no port', async () => {
    const root = createProject({ files: {} });
    const db = IngestDatabase.open({ folder: join(root, 'data') }).database();
    const key = join(root, 'udp.key');

    IngestUdpKey.make({ file: key });

    const udp = new IngestUdp({
      config: { host: '127.0.0.1', port: 0, key },
      db,
      batches: new IngestBatches({ db }),
    });
    const started = udp.listen();

    udp.close();

    const port = await Promise.race([
      started,
      Bun.sleep(2000).then(() => {
        return 'pending';
      }),
    ]);
    expect(port).toBe(0);
  });

  test('is free again once the server is closed', async () => {
    const server = await listen();

    server.udp.close();

    const socket = createSocket('udp4');
    const ready = Promise.withResolvers<void>();

    socket.once('error', ready.reject);
    socket.bind(server.port, '127.0.0.1', () => {
      return ready.resolve();
    });

    const [again] = await Promise.allSettled([ready.promise]);
    expect(again.status).toBe('fulfilled');
    socket.close();
  });

  test('that another holds is a start that fails', async () => {
    const taken = await bound();
    const root = createProject({ files: {} });
    const db = IngestDatabase.open({ folder: join(root, 'data') }).database();
    const key = join(root, 'udp.key');

    IngestUdpKey.make({ file: key });

    const udp = new IngestUdp({
      config: { host: '127.0.0.1', port: taken.address().port, key },
      db,
      batches: new IngestBatches({ db }),
    });
    const closed = spyOn(Socket.prototype, 'close');
    const [started] = await Promise.allSettled([udp.listen()]);
    const times = closed.mock.calls.length;

    closed.mockRestore();
    expect(started.status).toBe('rejected');
    expect(times).toBe(1);
  });

  test('takes an IPv4 client on the IPv6 wildcard', async () => {
    const server = await listen({ host: '::' });

    const sent = await sender(server).send({ rows: [row(1)] });

    expect(sent).toMatchObject({ status: 'sent' });
  });
});

describe('a client that has gone', () => {
  const refused = (opts: { calls: unknown[][] }): boolean => {
    return opts.calls.some(([event, payload]) => {
      return (
        event === 'error' &&
        payload instanceof Error &&
        'code' in payload &&
        payload.code === 'ECONNREFUSED'
      );
    });
  };

  /** A client that sends a handshake datagram and closes in the send callback, so the server answers a port that is closed. */
  const leave = async (opts: { port: number }): Promise<void> => {
    const client = createSocket('udp4');
    const gone = Promise.withResolvers<void>();

    client.send(
      UdpWire.hello0({ random: randomBytes(UdpConstants.RANDOM_BYTES) }),
      opts.port,
      '127.0.0.1',
      () => {
        client.close();
        gone.resolve();
      },
    );
    await gone.promise;
  };

  const errorLines = (opts: { lines: unknown[][] }): string[] => {
    return opts.lines.map((args) => {
      return args.join(' ');
    });
  };

  test('is no error: a reply to a closed port comes back as ECONNREFUSED and is said at debug level only', async () => {
    const server = await listen();
    const emitted = spyOn(Socket.prototype, 'emit');
    const said = spyOn(console, 'error').mockImplementation(() => {});

    try {
      const deadline = Date.now() + 4000;

      // A fresh client each round, until the system reports the refused reply: neither a fast nor a slow runner decides.
      while (!refused({ calls: emitted.mock.calls }) && Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop -- one client after the other, until the refused reply is reported
        await leave({ port: server.port });
        // oxlint-disable-next-line no-await-in-loop -- gives the server the time to answer
        await Bun.sleep(50);
      }

      expect(refused({ calls: emitted.mock.calls }), 'the refused reply was forced').toBe(true);
      expect(
        errorLines({ lines: said.mock.calls }).filter((text) => {
          return text.includes('ECONNREFUSED');
        }),
      ).toEqual([]);
    } finally {
      emitted.mockRestore();
      said.mockRestore();
    }
  });

  test('any other error of the listener socket is still said at error level', async () => {
    const server = await listen();
    const said = spyOn(console, 'error').mockImplementation(() => {});

    try {
      const socket: unknown = Reflect.get(server.udp, 'socket');

      expect(socket).toBeInstanceOf(Socket);

      if (socket instanceof Socket) {
        socket.emit('error', Object.assign(new Error('boom'), { code: 'EACCES' }));
      }

      expect(
        errorLines({ lines: said.mock.calls }).filter((text) => {
          return text.includes('udp: boom');
        }),
      ).toHaveLength(1);
    } finally {
      said.mockRestore();
    }
  });
});
