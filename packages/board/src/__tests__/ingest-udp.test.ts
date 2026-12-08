import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createSocket } from 'node:dgram';
import type { Socket } from 'node:dgram';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { UdpHandshake } from '../../../cli/src/transports/udp-handshake.ts';
import type { UdpSession } from '../../../cli/src/transports/udp-session.ts';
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
    expect('dead' in sent ? sent.dead.map((one) => one.row.seq) : []).toEqual([2]);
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
      const said = spyOn(process.stderr, 'write').mockImplementation(() => true);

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

    const data = through.sent.filter((datagram) => datagram[0] === 5);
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

    socket.on('message', (datagram) => answered.resolve(datagram));
    socket.send(first, server.port, '127.0.0.1');

    const cookie = await answered.promise;
    expect(cookie.length).toBeLessThanOrEqual(first.length);
  });
});

/** A client driven by hand over the handshake of the real one. */
const byHand = async (
  server: { port: number; serverKey: string; token: string },
  opts: { isSilent?: boolean } = {},
) => {
  const socket = await bound();
  const handshake = new UdpHandshake({ serverKey: server.serverKey });
  const shaken = Promise.withResolvers<UdpSession>();

  const hear = (datagram: Buffer): void => {
    const got = handshake.receive({ datagram });

    if (got !== undefined && 'answer' in got) {
      socket.send(got.answer, server.port, '127.0.0.1');
    }

    if (got !== undefined && 'session' in got) {
      shaken.resolve(got.session);
    }
  };

  socket.on('message', hear);
  socket.send(handshake.send, server.port, '127.0.0.1');

  const session = await shaken.promise;

  socket.off('message', hear);

  const sealed = (type: number, body: unknown): Buffer => {
    const made = session.seal({
      plaintext: Buffer.concat([Buffer.from([type]), Buffer.from(JSON.stringify(body))]),
    });

    return 'datagram' in made ? made.datagram : Buffer.alloc(0);
  };

  /** The status the ack of `datagram` sent from `from` says; `undefined` when none comes. */
  const ask = async (datagram: Buffer, from: Socket = socket): Promise<number | undefined> => {
    const answered = Promise.withResolvers<number | undefined>();

    const read = (reply: Buffer): void => {
      const opened = session.open({ datagram: reply });

      if (opened !== undefined) {
        answered.resolve(JSON.parse(opened.plaintext.subarray(1).toString('utf8')).status);
      }
    };

    from.on('message', read);
    from.send(datagram, server.port, '127.0.0.1');

    const status = await Promise.race([answered.promise, Bun.sleep(200).then(() => undefined)]);

    from.off('message', read);

    return status;
  };

  if (!opts.isSilent) {
    await ask(sealed(1, { v: 1, token: server.token, pad: '0'.repeat(80) }));
  }

  const events = (batch: number, event: unknown = {}): Buffer =>
    sealed(2, { v: 1, origin: A, batch, events: [{ seq: batch, event }] });

  return { ask, events, sealed };
};

describe('the address a udp server answers', () => {
  const AUTH = (token: string, pad: number) => ({ v: 1, token, pad: '0'.repeat(pad) });

  test('is answered in full where the handshake proved it, and nowhere else with more than was sent', async () => {
    const server = await listen();
    const client = await byHand(server);
    const elsewhere = await bound();
    // Refused, so the ack of each names it and is longer than it.
    const home = await client.ask(client.events(1));
    const first = await client.ask(client.events(2), elsewhere);
    const second = await client.ask(client.events(3), elsewhere);
    // Stored: its ack is shorter than it, so a client whose address changed still hears it.
    const short = await client.ask(client.events(4, JSON.parse(row(4).line)), elsewhere);
    const back = await client.ask(client.events(5));

    expect([home, first, second, short, back]).toEqual([200, undefined, undefined, 200, 200]);
  });

  test('gets no ack of a token longer than the AUTH, from an address that proved nothing', async () => {
    const server = await listen();
    const client = await byHand(server, { isSilent: true });
    const elsewhere = await bound();

    const bare = await client.ask(client.sealed(1, AUTH(server.token, 0)), elsewhere);
    const padded = await client.ask(client.sealed(1, AUTH(server.token, 80)), elsewhere);

    expect([bare, padded]).toEqual([undefined, 200]);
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

    const port = await Promise.race([started, Bun.sleep(2000).then(() => 'pending')]);
    expect(port).toBe(0);
  });

  test('is free again once the server is closed', async () => {
    const server = await listen();

    server.udp.close();

    const socket = createSocket('udp4');
    const ready = Promise.withResolvers<void>();

    socket.once('error', ready.reject);
    socket.bind(server.port, '127.0.0.1', () => ready.resolve());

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
    const [started] = await Promise.allSettled([udp.listen()]);

    expect(started.status).toBe('rejected');
  });

  test('takes an IPv4 client on the IPv6 wildcard', async () => {
    const server = await listen({ host: '::' });

    const sent = await sender(server).send({ rows: [row(1)] });

    expect(sent).toMatchObject({ status: 'sent' });
  });
});
