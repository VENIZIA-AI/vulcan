import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:tls';
import type { Server, TlsOptions } from 'node:tls';
import { RecordValue } from '../../common/record.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import { TransportSenders } from '../../transports/senders.ts';
import { Shipper } from '../../transports/shipper.ts';
import { ShipperSpawner } from '../../transports/spawner.ts';
import { TcpSender } from '../../transports/tcp-sender.ts';
import type { ITcpSenderOptions } from '../../transports/tcp-sender.ts';
import { certificate } from '../helpers/certificate.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { clock } from '../helpers/ship-fixtures.helper.ts';

const servers: Server[] = [];

afterAll(() => {
  for (const server of servers) {
    server.close();
  }

  removeProjects();
});
setDefaultTimeout(30_000);

const pair = await certificate();

const frame = (body: unknown): Buffer => {
  const text = Buffer.from(JSON.stringify(body));
  const head = Buffer.alloc(4);

  head.writeUInt32BE(text.length);

  return Buffer.concat([head, text]);
};

/** A server of the frame protocol: `answer` gets each frame and says what goes back, as a frame, raw bytes or nothing. */
const listen = async (opts: {
  answer: (body: Record<string, unknown>) => unknown;
  tls?: TlsOptions;
}) => {
  const frames: Record<string, unknown>[] = [];
  const server = createServer({ cert: pair.cert, key: pair.key, ...opts.tls }, (socket) => {
    let held = Buffer.alloc(0);

    socket.on('error', () => socket.destroy());
    socket.on('data', (chunk: Buffer) => {
      held = Buffer.concat([held, chunk]);

      while (held.length >= 4 && held.length >= 4 + held.readUInt32BE(0)) {
        const body: unknown = JSON.parse(held.subarray(4, 4 + held.readUInt32BE(0)).toString());

        held = held.subarray(4 + held.readUInt32BE(0));

        const got = RecordValue.isRecord(body) ? body : {};

        frames.push(got);

        const reply = opts.answer(got);

        if (Buffer.isBuffer(reply)) {
          socket.write(reply);
        } else if (reply === null) {
          socket.end();
        } else if (reply !== undefined) {
          socket.write(frame(reply));
        }
      }
    });
  });

  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = server.address();
  const port = address !== null && typeof address === 'object' ? address.port : 0;

  return { frames, port };
};

/** The ack of the contract for the batch in `body`, or the answer to an auth frame. */
const ack = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  body['op'] === 'auth'
    ? { v: 1, status: 200 }
    : { v: 1, status: 200, batch: body['batch'], base: body['batch'], rejected: [], ...extra };

const sender = (opts: { port: number } & Partial<ITcpSenderOptions>) =>
  new TcpSender({
    host: '127.0.0.1',
    origin: 'o',
    timeoutMs: 2000,
    tls: { ca: pair.cert },
    ...opts,
  });

const rows = [
  { seq: 1, line: JSON.stringify({ id: 'a' }) },
  { seq: 2, line: JSON.stringify({ id: 'b' }) },
];

describe('a batch over tcp', () => {
  test('the token goes first in its own frame, then the batch, and the ack moves the cursor', async () => {
    const server = await listen({ answer: (body) => ack(body) });
    const sent = await sender({ port: server.port, token: 'T0KEN' }).send({ rows });

    expect(sent).toEqual({ status: ShipStatuses.SENT, ackedSeq: 2, dead: [] });
    expect(server.frames[0]).toEqual({ v: 1, op: 'auth', token: 'T0KEN' });
    expect(server.frames[1]).toEqual({
      v: 1,
      origin: 'o',
      batch: 1,
      events: [
        { seq: 1, event: { id: 'a' } },
        { seq: 2, event: { id: 'b' } },
      ],
    });
  });

  test('with no token there is no auth frame; a refused event is a dead letter', async () => {
    const server = await listen({
      answer: (body) => ack(body, { rejected: [{ seq: 2, reason: 'scope' }] }),
    });
    const sent = await sender({ port: server.port }).send({ rows });

    expect(server.frames).toHaveLength(1);
    expect(sent).toMatchObject({ ackedSeq: 2, dead: [{ reason: 'scope' }], noticeKey: 'scope' });
  });

  test.each([
    [400, { status: ShipStatuses.SPLIT, reason: 'bad_event' }],
    [413, { status: ShipStatuses.SPLIT, reason: 'too_big' }],
    [401, { status: ShipStatuses.HALT }],
    [403, { status: ShipStatuses.HALT }],
    [426, { status: ShipStatuses.HALT }],
    [500, { status: ShipStatuses.RETRY }],
  ])('status %i', async (status, expected) => {
    const server = await listen({ answer: () => ({ v: 1, status }) });
    const sent = await sender({ port: server.port }).send({ rows });

    expect(sent).toMatchObject(expected);
  });

  test('a refused token halts and no event is sent', async () => {
    const server = await listen({ answer: () => ({ v: 1, status: 401 }) });
    const sent = await sender({ port: server.port, token: 'T0KEN' }).send({ rows });

    expect(sent).toMatchObject({ status: ShipStatuses.HALT });
    expect(server.frames).toHaveLength(1);
  });

  test('429 waits as long as retryMs says', async () => {
    const server = await listen({ answer: () => ({ v: 1, status: 429, retryMs: 7000 }) });
    const sent = await sender({ port: server.port }).send({ rows });

    expect(sent).toMatchObject({ status: ShipStatuses.RETRY, retryMs: 7000 });
  });

  test.each([
    ['closes with no answer', null],
    ['stays silent', undefined],
    ['announces a frame longer than an ack', Buffer.from([0x7f, 0xff, 0xff, 0xff])],
    ['sends what is no JSON', Buffer.from([0, 0, 0, 1, 0x7b])],
  ])('a server that %s is tried again', async (_, reply) => {
    const server = await listen({ answer: () => reply });
    const sent = await sender({ port: server.port, timeoutMs: 300 }).send({ rows });

    expect(sent).toMatchObject({ status: ShipStatuses.RETRY });
  });
});

describe('how a tcp server is trusted', () => {
  const trusted = async (opts: Partial<ITcpSenderOptions>, tls: TlsOptions = {}) => {
    const server = await listen({ answer: (body) => ack(body), tls });
    const sent = await sender({ port: server.port, token: 'T0KEN', ...opts }).send({ rows });

    return { sent, frames: server.frames };
  };

  test('a certificate the CA does not cover gets nothing', async () => {
    const { sent, frames } = await trusted({ tls: {} });

    expect(sent).toMatchObject({ status: ShipStatuses.RETRY });
    expect(frames).toEqual([]);
  });

  test('NODE_TLS_REJECT_UNAUTHORIZED=0 turns off neither verification nor the pin', async () => {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

    try {
      const open = await trusted({ tls: {} });
      const pinned = await trusted({ tls: { ca: pair.cert, pins: ['0'.repeat(64)] } });

      expect(open.frames).toEqual([]);
      expect(pinned.frames).toEqual([]);
      expect(pinned.sent).toMatchObject({ status: ShipStatuses.HALT });
    } finally {
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    }
  });

  test('a pin that matches lets it through; one that does not halts before the token is sent', async () => {
    const right = await trusted({ tls: { ca: pair.cert, pins: [pair.pin] } });
    const wrong = await trusted({ tls: { ca: pair.cert, pins: ['0'.repeat(64)] } });

    expect(right.sent).toMatchObject({ status: ShipStatuses.SENT });
    expect(wrong.sent).toMatchObject({ status: ShipStatuses.HALT });
    expect(wrong.frames).toEqual([]);
  });

  test('a server that speaks TLS 1.2 only gets nothing', async () => {
    const { sent, frames } = await trusted({}, { maxVersion: 'TLSv1.2' });

    expect(sent).toMatchObject({ status: ShipStatuses.RETRY });
    expect(frames).toEqual([]);
  });

  test('the token is not in the error', async () => {
    const sent = await sender({ port: 1, token: 'T0KEN' }).send({ rows });

    expect(JSON.stringify(sent)).not.toContain('T0KEN');
  });
});

describe('a tcp entry of a synced project', () => {
  test('is built from the config and the profile, and its events reach the server', async () => {
    const server = await listen({ answer: (body) => ack(body) });
    const tracked = {
      name: 'central',
      type: 'tcp',
      use: true,
      host: '127.0.0.1',
      port: server.port,
      tls: { ca: { file: 'ca.pem' } },
    };
    const root = createProject({
      files: {
        'ca.pem': pair.cert,
        '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: 'ACME' }, board: { events: { hooks: { use: true }, transports: [tracked] } } })};\n`,
      },
    });
    const synced = runCli({ args: ['project', 'sync'], cwd: root, env: hermeticEnv() });

    expect(synced.code, synced.stderr).toBe(0);
    mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
    writeFileSync(join(root, '.agents/local/secrets/t'), 'T0KEN', { mode: 0o600 });
    writeFileSync(
      join(root, '.agents/local/profile.json'),
      JSON.stringify({
        schemaVersion: 1,
        board: {
          events: {
            transports: {
              central: {
                type: 'tcp',
                use: true,
                token: {
                  use: true,
                  secret: { file: '.agents/local/secrets/t' },
                  sendTo: '127.0.0.1',
                },
              },
            },
          },
        },
      }),
    );

    using store = EventStore.open({ root });

    store.append({
      project: 'ACME',
      events: [EventLog.build({ type: 'commit', actor: 'a', source: 'cli', summary: 'one' })],
      transports: ActiveTransports.read({ root }),
    });

    // What a hook and `event ship --wake` start from.
    expect(
      ShipperSpawner.due({
        root,
        db: store.database(),
        set: ActiveTransports.read({ root }),
        now: Date.now(),
      }),
    ).toEqual(['central']);

    const built = await TransportSenders.build({
      root,
      db: store.database(),
      name: 'central',
      origin: 'o',
    });

    expect(built.sender).toBeInstanceOf(TcpSender);

    const code = await Shipper.run({ root, name: 'central', ...built, clock: clock() });

    expect(code).toBe(0);
    expect(server.frames[0]).toEqual({ v: 1, op: 'auth', token: 'T0KEN' });
    expect(JSON.stringify(server.frames[1])).toContain('"summary":"one"');
  });

  test('a token too long for the first frame halts and nothing is sent', async () => {
    const server = await listen({ answer: (body) => ack(body) });
    const sent = await sender({ port: server.port, token: 'x'.repeat(5000) }).send({ rows });

    expect(sent).toMatchObject({ status: ShipStatuses.HALT });
    expect(server.frames).toEqual([]);
  });
});
