import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { certificate } from '../../../cli/src/__tests__/helpers/certificate.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTcp } from '../ingest/tcp.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { BOARD_DIST } from './board.helper.ts';
import {
  A,
  answered,
  auth,
  B,
  cleanUp,
  listen,
  pair,
  raw,
  row,
  sender,
} from './ingest-tcp.helper.ts';

afterAll(removeProjects);

afterEach(cleanUp);

describe('a tcp shipper against the listener', () => {
  test('has its batch stored and acknowledged, with what was refused', async () => {
    const server = await listen();

    const sent = await sender(server).send({ rows: [row(1), row(2, { project: 'OTHER' })] });

    expect(sent).toMatchObject({ status: 'sent', ackedSeq: 2 });
    expect(
      'dead' in sent
        ? sent.dead.map((one) => {
            return one.reason;
          })
        : [],
    ).toEqual(['scope']);
    expect(server.stored()).toBe(1);
  });

  test.each([
    ['a wrong token', { token: 'not-a-token' }, 100],
    ['no token', { token: undefined }, 100],
    ['no token and a batch longer than the first frame may be', { token: undefined }, 8000],
  ])('halts with %s, and nothing is stored', async (_name, over, length) => {
    const server = await listen();

    const sent = await sender({ port: server.port, ...over }).send({
      rows: [row(1, { summary: 'x'.repeat(length) })],
    });

    expect(sent).toMatchObject({ status: 'halt' });
    expect(server.stored()).toBe(0);
  });

  test('halts once its token is revoked, and as another copy than the token is bound to', async () => {
    const server = await listen();

    await sender(server).send({ rows: [row(1)] });

    const other = await sender({ ...server, origin: B }).send({ rows: [row(2)] });
    expect(other).toMatchObject({ status: 'halt' });

    IngestTokens.revoke({ db: server.db, id: server.id });

    const revoked = await sender(server).send({ rows: [row(3)] });
    expect(revoked).toMatchObject({ status: 'halt' });
    expect(server.stored()).toBe(1);
  });

  test('waits as long as it is told once its day is used up', async () => {
    const server = await listen({ quotaBytes: 10 });

    const sent = await sender(server).send({ rows: [row(1)] });

    expect(sent).toMatchObject({ status: 'retry' });
    expect('retryMs' in sent ? sent.retryMs : 0).toBeGreaterThan(0);
  });
});

describe('what a frame may be', () => {
  test.each([
    ['no JSON', 'not json', 400],
    ['another version', { v: 2 }, 426],
    ['no batch', { v: 1, origin: A }, 400],
    ['an origin that is none', { v: 1, origin: 'x', batch: 1, events: [] }, 400],
  ])('answers %s with %i and closes', async (_name, body, status) => {
    const server = await listen();
    const link = await raw(server);

    link.send(auth(server.token));
    await answered(link, 1);
    link.send(body);

    const answers = await answered(link, 2);
    expect(answers[1]).toMatchObject({ v: 1, status });
    await link.closed;
  });

  test('is 413 by its length alone after the token, before the bytes arrive', async () => {
    const server = await listen();
    const link = await raw(server);

    link.send(auth(server.token));
    await answered(link, 1);
    link.socket.write(Buffer.from([0x00, 0x10, 0x00, 0x01]));

    const answers = await answered(link, 2);
    expect(answers[1]).toEqual({ v: 1, status: 413 });
    await link.closed;
  });

  test('may arrive in pieces, and more than one batch goes over one connection', async () => {
    const server = await listen();
    const link = await raw(server);
    const event: unknown = JSON.parse(row(1).line);
    const text = Buffer.from(JSON.stringify(auth(server.token)));
    const length = Buffer.alloc(4);

    length.writeUInt32BE(text.length);

    const frameBytes = Buffer.concat([length, text]);

    for (const byte of frameBytes) {
      link.socket.write(Buffer.from([byte]));
    }

    await answered(link, 1);
    link.send({ v: 1, origin: A, batch: 7, events: [{ seq: 1, event }] });
    link.send({ v: 1, origin: A, batch: 8, events: [{ seq: 1, event }] });

    const answers = await answered(link, 3);
    expect(answers.slice(1)).toMatchObject([
      { status: 200, batch: 7, base: 7 },
      { status: 200, batch: 8, base: 8 },
    ]);
    expect(server.stored()).toBe(1);
  });
});

describe('what a connection may take of the listener', () => {
  test('is 503 and the end when no token came in time', async () => {
    const server = await listen({ limits: { authMs: 50 } });
    const link = await raw(server);

    await link.closed;

    expect(link.answers).toEqual([{ v: 1, status: 503 }]);
  });

  /** A connection that never starts TLS: resolves once the server drops it, `false` when it still holds after two seconds. */
  const silent = async (port: number): Promise<{ dropped: Promise<boolean>; end: () => void }> => {
    const closed = Promise.withResolvers<boolean>();
    const timer = setTimeout(() => {
      return closed.resolve(false);
    }, 2000);
    const socket = await Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: {
        data: () => {},
        close: () => {
          clearTimeout(timer);
          closed.resolve(true);
        },
      },
    });

    return {
      dropped: closed.promise,
      end: () => {
        return socket.end();
      },
    };
  };

  test('is dropped when its handshake is not done in time', async () => {
    const server = await listen({ limits: { handshakeMs: 100 } });

    const link = await silent(server.port);

    const isDropped = await link.dropped;
    expect(isDropped).toBe(true);
  });

  test('keeps a connection whose handshake was done in time', async () => {
    const server = await listen({ limits: { handshakeMs: 100 } });
    const link = await raw(server);

    await Bun.sleep(250);
    link.send(auth(server.token));

    const answers = await answered(link, 1);
    expect(answers).toEqual([{ v: 1, status: 200 }]);
  });

  test('is dropped past the number a listener takes in all', async () => {
    const server = await listen({ limits: { connections: 1 } });
    const first = await raw(server);

    const second = await raw(server);

    expect([first.isOpen, second.isOpen]).toEqual([true, false]);
  });

  test('is 503 when a frame it began does not arrive in time', async () => {
    const server = await listen({ limits: { frameMs: 100 } });
    const link = await raw(server);

    link.send(auth(server.token));
    await answered(link, 1);
    link.socket.write(Buffer.from([0x00, 0x00, 0x00, 0x64, 0x7b]));

    await link.closed;

    expect(link.answers[1]).toEqual({ v: 1, status: 503 });
  });

  test('is no longer than a connection may live, token or not', async () => {
    const server = await listen({ limits: { lifeMs: 150 } });
    const link = await raw(server);

    link.send(auth(server.token));
    await answered(link, 1);

    await link.closed;

    expect(link.answers).toHaveLength(1);
  });

  test('is one of the places of its source, which a close gives back', async () => {
    const server = await listen({ perSource: 1 });
    const first = await raw(server);

    const second = await raw(server);
    await second.closed;
    expect(second.isOpen).toBe(false);

    first.socket.destroy();
    await Bun.sleep(50);

    const third = await raw(server);
    expect(third.isOpen).toBe(true);
  });

  test('is one of the places of its token, past which it is told to try again', async () => {
    const server = await listen({ limits: { perToken: 1 } });
    const first = await raw(server);

    first.send(auth(server.token));
    await answered(first, 1);

    const second = await raw(server);
    second.send(auth(server.token));

    const answers = await answered(second, 1);
    expect(answers).toEqual([{ v: 1, status: 503 }]);

    first.socket.destroy();
    await Bun.sleep(50);

    const third = await raw(server);
    third.send(auth(server.token));

    const after = await answered(third, 1);
    expect(after).toEqual([{ v: 1, status: 200 }]);
  });
});

describe('who a tcp listener speaks to', () => {
  test('is no one below TLS 1.3', async () => {
    const server = await listen();

    const link = await raw({ port: server.port, tls: { maxVersion: 'TLSv1.2' } });

    expect(link.isOpen).toBe(false);
  });

  test('is only a client with a certificate of the client CA, when one is set, and it still needs a token', async () => {
    const mine = await certificate();
    const server = await listen({ clientCa: join(mine.dir, 'c.pem') });

    const bare = await raw(server);
    bare.send(auth(server.token));
    await bare.closed;
    expect(bare.answers).toEqual([]);

    const shown = await raw({ port: server.port, tls: { cert: mine.cert, key: mine.key } });
    shown.send({ v: 1, origin: A, batch: 1, events: [] });

    const answers = await answered(shown, 1);
    expect(answers).toEqual([{ v: 1, status: 401 }]);
  });

  test('is no one once it is closed, also on a connection it held', async () => {
    const server = await listen();
    const link = await raw(server);

    await server.tcp.close();
    await link.closed;

    const after = await raw(server);
    expect(after.isOpen).toBe(false);
  });

  test.each([
    ['its group', 0o640],
    ['everyone', 0o604],
  ])('is not started with a key %s can read', async (_who, mode) => {
    const other = await certificate();
    const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
    const db = store.database();
    const key = join(other.dir, 'k.pem');
    const tcp = new IngestTcp({
      config: {
        host: '127.0.0.1',
        port: 0,
        certificate: join(other.dir, 'c.pem'),
        key,
        perSource: 8,
      },
      db,
      batches: new IngestBatches({ db }),
    });

    chmodSync(key, mode);

    const [refused] = await Promise.allSettled([tcp.listen()]);
    expect(refused.status).toBe('rejected');
  });
});

describe('a server with a tcp listener in its config', () => {
  const configured = (tcp: Record<string, unknown>, more: Record<string, unknown> = {}) => {
    const root = createProject({ files: {} });
    const file = join(root, 'ingest.json');

    writeFileSync(file, JSON.stringify({ data: 'data', http: { port: 0 }, tcp, ...more }), {
      mode: 0o600,
    });
    chmodSync(join(pair.dir, 'k.pem'), 0o600);

    return { root, file };
  };

  const tcp = {
    host: '127.0.0.1',
    port: 0,
    certificate: join(pair.dir, 'c.pem'),
    key: join(pair.dir, 'k.pem'),
  };

  test('listens on both, over one database and one quota', async () => {
    // Room for one of these lines and not for two.
    const { root, file } = configured(tcp, { quota: { value: 250, unit: 'byte' } });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });

    const started = await IngestServer.start({ config: IngestConfig.read({ file }) });
    const port = Number(new URL(started?.tcp ?? '').port);
    const event: unknown = JSON.parse(row(1).line);
    const overHttp = await fetch(started?.url ?? '', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ v: 1, origin: A, batch: 1, events: [{ seq: 1, event }] }),
    });
    const overTcp = await sender({ port, token }).send({ rows: [row(2)] });

    expect(started?.tcp).toStartWith('tcp://127.0.0.1:');
    expect(overHttp.status).toBe(200);
    expect(overTcp).toMatchObject({ status: 'retry' });
    expect(store.database().query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 1 });
    store.close();
  });

  test('is served by the built bundle, which stops with a connection open and says nothing else', async () => {
    const { root, file } = configured(tcp);
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });

    store.close();

    const child = Bun.spawn({
      cmd: [process.execPath, BOARD_DIST, 'ingest', 'serve', '--config', file],
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const first = await child.stdout.getReader().read();
    const [, address] = new TextDecoder().decode(first.value).trim().split('\n');
    const link = await raw({ port: Number(new URL(address).port) });

    link.send(auth(token));

    const answers = await answered(link, 1);
    expect(answers).toEqual([{ v: 1, status: 200 }]);

    child.kill('SIGTERM');

    const code = await child.exited;
    const response = new Response(child.stderr);
    const said = await response.text();
    expect([code, said]).toEqual([0, '']);
    await link.closed;
  });

  test.each([
    ['no host', { ...tcp, host: undefined }, 'tcp.host'],
    ['no certificate', { ...tcp, certificate: undefined }, 'tcp.certificate'],
    ['no key', { ...tcp, key: undefined }, 'tcp.key'],
    ['a port that is none', { ...tcp, port: 70_000 }, 'tcp.port'],
    ['no place for a source', { ...tcp, perSource: 0 }, 'tcp.perSource'],
    ['a key it does not know', { ...tcp, ciphers: 'x' }, 'tcp.ciphers'],
  ])('refuses %s', (_name, given, word) => {
    const { file } = configured(given);

    expect(() => {
      return IngestConfig.read({ file });
    }).toThrow(word);
  });
});
