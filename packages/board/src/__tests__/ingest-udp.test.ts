import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { createSocket } from 'node:dgram';
import type { Socket } from 'node:dgram';
import { chmodSync, existsSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { ServerKey } from '../../../cli/src/transports/server-key.ts';
import { UdpHandshake } from '../../../cli/src/transports/udp-handshake.ts';
import { UdpSender } from '../../../cli/src/transports/udp-sender.ts';
import type { UdpSession } from '../../../cli/src/transports/udp-session.ts';
import { IngestCommand } from '../commands/ingest.command.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';
import { IngestUdp } from '../ingest/udp.ts';
import { BOARD_DIST } from './board.helper.ts';

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const TIMERS = {
  helloMs: 50,
  handshakeMs: 1000,
  authMs: 50,
  authTries: 8,
  retransmitMs: 40,
  retransmitCapMs: 200,
  missed: 3,
  stallMs: 2000,
};

const closing: { close: () => void }[] = [];

afterAll(removeProjects);

afterEach(async () => {
  for (const one of closing.splice(0)) {
    one.close();
  }

  await IngestServer.stop();
});

/** A listener on a port of its own over a database and a key of its own, with one token for `ACME`. */
const listen = async (opts: { quotaBytes?: number; host?: string } = {}) => {
  const root = createProject({ files: {} });
  const store = IngestDatabase.open({ folder: join(root, 'data') });
  const db = store.database();
  const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });
  const key = join(root, 'udp.key');
  const serverKey = IngestUdpKey.make({ file: key });
  const udp = new IngestUdp({
    config: { host: opts.host ?? '127.0.0.1', port: 0, key },
    db,
    batches: new IngestBatches({ db, quotaBytes: opts.quotaBytes }),
  });

  closing.push(udp);

  const port = await udp.listen();
  const stored = () => db.query<{ n: number }, []>('SELECT count(*) AS n FROM event').get()?.n;

  return { db, id, token, udp, port, serverKey, stored };
};

const row = (seq: number, over: Record<string, unknown> = {}) => ({
  seq,
  line: JSON.stringify({
    id: `event-${String(seq).padStart(6, '0')}`,
    ts: new Date().toISOString(),
    project: 'ACME',
    actor: 'a',
    type: 'commit',
    summary: 's',
    source: 'cli',
    ...over,
  }),
});

const sender = (opts: { port: number; serverKey: string; token: string; origin?: string }) => {
  const made = new UdpSender({
    host: '127.0.0.1',
    family: 'ip4',
    origin: A,
    window: 32,
    rotate: { ms: 600_000, packets: 100_000 },
    timers: TIMERS,
    ...opts,
  });

  closing.push(made);

  return made;
};

const bound = async (): Promise<Socket> => {
  const socket = createSocket('udp4');
  const ready = Promise.withResolvers<void>();

  socket.bind(0, '127.0.0.1', () => ready.resolve());
  await ready.promise;
  closing.push(socket);

  return socket;
};

/** Stands between a client and the server, and keeps what the client sent. */
const relay = async (opts: { port: number }) => {
  const front = await bound();
  const back = await bound();
  const sent: Buffer[] = [];
  let client = 0;

  front.on('message', (datagram, from) => {
    client = from.port;
    sent.push(datagram);
    back.send(datagram, opts.port, '127.0.0.1');
  });
  back.on('message', (datagram) => front.send(datagram, client, '127.0.0.1'));

  return { port: front.address().port, sent };
};

/** What the server answers `datagrams` sent from an address of their own. */
const heard = async (opts: { port: number; datagrams: Buffer[] }): Promise<number> => {
  const socket = await bound();
  let answers = 0;

  socket.on('message', () => {
    answers += 1;
  });

  for (const datagram of opts.datagrams) {
    socket.send(datagram, opts.port, '127.0.0.1');
  }

  await Bun.sleep(150);

  return answers;
};

const long = (seq: number, over: Record<string, unknown> = {}) =>
  row(seq, { summary: 'x'.repeat(4000), ...over });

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

  test('is to be sent again when the database cannot take it, and the server stays up', async () => {
    const server = await listen();
    const client = sender(server);
    const said = spyOn(process.stderr, 'write').mockImplementation(() => true);

    server.db.run('ALTER TABLE event RENAME TO away');

    const failed = await client.send({ rows: [row(1)] });

    server.db.run('ALTER TABLE away RENAME TO event');

    const sent = await client.send({ rows: [row(1)] });

    said.mockRestore();
    expect(failed).toMatchObject({ status: 'retry', error: 'status 500' });
    expect(sent).toMatchObject({ status: 'sent', ackedSeq: 1 });
  });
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
const byHand = async (server: { port: number; serverKey: string; token: string }) => {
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

  await ask(sealed(1, { v: 1, token: server.token, pad: '0'.repeat(80) }));

  const events = (batch: number, event: unknown = {}): Buffer =>
    sealed(2, { v: 1, origin: A, batch, events: [{ seq: batch, event }] });

  return { ask, events };
};

describe('the address a udp server answers', () => {
  test('moves to where a later datagram comes from; an earlier one from elsewhere gets nothing longer than itself', async () => {
    const server = await listen();
    const client = await byHand(server);
    const elsewhere = await bound();
    // Refused, so its ack names it twice and is longer than it.
    const held = client.events(1);

    const first = await client.ask(client.events(2));
    const early = await client.ask(held, elsewhere);
    const moved = await client.ask(client.events(3), elsewhere);

    expect([first, early, moved]).toEqual([200, undefined, 200]);
  });
});

describe('the socket of a udp server', () => {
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

  test.each([
    ['127.0.0.1', '00000000000000000000ffff7f000001'],
    ['::ffff:127.0.0.1', '00000000000000000000ffff7f000001'],
    ['::1', '00000000000000000000000000000001'],
    ['fe80::1%eth0', 'fe800000000000000000000000000001'],
    ['2001:db8::2:1', '20010db8000000000000000000020001'],
    ['2001:db8:1:2:3:4:5:6', '20010db8000100020003000400050006'],
    ['::', '00000000000000000000000000000000'],
  ])('reads %s as the same 16 bytes whichever way it is written', (address, hex) => {
    expect(IngestUdp.bytesOf({ address }).toString('hex')).toBe(hex);
  });
});

describe('the key of a udp server', () => {
  const file = () => join(createProject({ files: {} }), 'udp.key');

  test('is made closed to others, and its public half is what a client pins', () => {
    const key = file();

    const serverKey = IngestUdpKey.make({ file: key });

    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(ServerKey.isValid({ value: serverKey })).toBe(true);
    expect(IngestUdpKey.load({ file: key }).serverKey.toString('base64')).toBe(serverKey);
  });

  test('is never written over a file that is there', () => {
    const key = file();

    writeFileSync(key, 'kept');

    expect(() => IngestUdpKey.make({ file: key })).toThrow('is there already');
  });

  test.each([
    ['its group can read', (key: string) => chmodSync(key, 0o640), 'chmod 600'],
    [
      'of another kind',
      (key: string) => {
        const { privateKey } = generateKeyPairSync('x25519');

        writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }));
      },
      'not an Ed25519 key',
    ],
  ])('is not loaded when it is %s', (_, spoil, message) => {
    const key = file();

    IngestUdpKey.make({ file: key });
    spoil(key);

    expect(() => IngestUdpKey.load({ file: key })).toThrow(message);
  });

  test('is not loaded through a link', () => {
    const key = file();

    IngestUdpKey.make({ file: key });
    symlinkSync(key, `${key}.link`);

    expect(() => IngestUdpKey.load({ file: `${key}.link` })).toThrow('not a file');
  });
});

describe('a udp section of the config', () => {
  const configured = (udp: unknown, more: Record<string, unknown> = {}) => {
    const root = createProject({ files: {} });
    const file = join(root, 'ingest.json');

    writeFileSync(file, JSON.stringify({ data: 'data', http: { port: 0 }, udp, ...more }), {
      mode: 0o600,
    });

    return { root, file };
  };

  const udp = { host: '127.0.0.1', port: 0, key: 'udp.key' };

  test('gets its key from key new, at the path it names', async () => {
    const { root, file } = configured(udp);
    const out = spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = spyOn(process.stderr, 'write').mockImplementation(() => true);

    const first = await IngestCommand.run({ args: ['key', 'new', '--config', file] });
    const printed = String(out.mock.calls[0]?.[0]).trim();
    const again = await IngestCommand.run({ args: ['key', 'new', '--config', file] });

    out.mockRestore();
    err.mockRestore();
    expect([first, again]).toEqual([0, 1]);
    expect(ServerKey.isValid({ value: printed })).toBe(true);
    expect(existsSync(join(root, 'udp.key'))).toBe(true);
  });

  test('is served beside http, over one database and one quota', async () => {
    // Room for one of these lines and not for two.
    const { root, file } = configured(udp, { quotaBytes: 250 });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    const serverKey = IngestUdpKey.make({ file: join(root, 'udp.key') });

    const started = await IngestServer.start({ config: IngestConfig.read({ file }) });
    const port = Number(new URL(started?.udp ?? '').port);
    const event: unknown = JSON.parse(row(1).line);
    const overHttp = await fetch(started?.url ?? '', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ v: 1, origin: A, batch: 1, events: [{ seq: 1, event }] }),
    });
    const overUdp = await sender({ port, serverKey, token }).send({ rows: [row(2)] });

    expect(started?.udp).toStartWith('udp://127.0.0.1:');
    expect(overHttp.status).toBe(200);
    expect(overUdp).toMatchObject({ status: 'retry' });
    store.close();
  });

  test('is served by the built bundle, which stops on SIGTERM and says nothing else', async () => {
    const { root, file } = configured(udp);
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    const serverKey = IngestUdpKey.make({ file: join(root, 'udp.key') });

    store.close();

    const child = Bun.spawn({
      cmd: [process.execPath, BOARD_DIST, 'ingest', 'serve', '--config', file],
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const first = await child.stdout.getReader().read();
    const [, address] = new TextDecoder().decode(first.value).trim().split('\n');
    const sent = await sender({
      port: Number(new URL(address).port),
      serverKey,
      token,
    }).send({ rows: [row(1)] });

    child.kill('SIGTERM');

    const code = await child.exited;
    const response = new Response(child.stderr);
    const said = await response.text();
    expect(sent).toMatchObject({ status: 'sent' });
    expect([code, said]).toEqual([0, '']);
  });

  test.each([
    ['a name for a host', { ...udp, host: 'localhost' }],
    ['no key', { host: '127.0.0.1', port: 0 }],
    ['a key it does not know', { ...udp, certificate: 'c.pem' }],
    ['no port', { host: '127.0.0.1', key: 'udp.key' }],
  ])('is refused with %s', (_, section) => {
    const { file } = configured(section);

    expect(() => IngestConfig.read({ file })).toThrow('udp');
  });
});
