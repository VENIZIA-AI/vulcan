import { chmodSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:tls';
import type { ConnectionOptions, TLSSocket } from 'node:tls';
import { certificate } from '../../../cli/src/__tests__/helpers/certificate.helper.ts';
import { createProject } from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { TcpSender } from '../../../cli/src/transports/tcp-sender.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTcp } from '../ingest/tcp.ts';
import { IngestTokens } from '../ingest/tokens.ts';

export const A = 'aaaaaaaaaaaaaaaa';

export const B = 'bbbbbbbbbbbbbbbb';

const made = await certificate();

// A folder of its own: the test files share this module, and each removes the projects the others made.
const own = mkdtempSync(join(tmpdir(), 'ingest-tcp-'));

copyFileSync(join(made.dir, 'c.pem'), join(own, 'c.pem'));

copyFileSync(join(made.dir, 'k.pem'), join(own, 'k.pem'));

process.on('exit', () => {
  return rmSync(own, { recursive: true, force: true });
});

export const pair = { ...made, dir: own };

const listening: IngestTcp[] = [];

const sockets: TLSSocket[] = [];

export const cleanUp = async (): Promise<void> => {
  const openSockets = sockets.splice(0);

  for (const socket of openSockets) {
    socket.destroy();
  }

  await Promise.all(
    listening.splice(0).map((one) => {
      return one.close();
    }),
  );
  await IngestServer.stop();
};

type TLimits = NonNullable<ConstructorParameters<typeof IngestTcp>[0]['limits']>;

/** A listener on a port of its own over a database of its own, with one token for `ACME`. */
export const listen = async (
  opts: { limits?: TLimits; perSource?: number; quotaBytes?: number; clientCa?: string } = {},
) => {
  chmodSync(join(pair.dir, 'k.pem'), 0o600);

  const store = IngestDatabase.open({ folder: join(createProject({ files: {} }), 'data') });
  const db = store.database();
  const { id, token } = IngestTokens.add({ db, projects: ['ACME'] });
  const tcp = new IngestTcp({
    config: {
      host: '127.0.0.1',
      port: 0,
      certificate: join(pair.dir, 'c.pem'),
      key: join(pair.dir, 'k.pem'),
      perSource: opts.perSource ?? 8,
      ...(opts.clientCa === undefined ? {} : { clientCa: opts.clientCa }),
    },
    db,
    batches: new IngestBatches({ db, quotaBytes: opts.quotaBytes }),
    limits: opts.limits,
  });

  listening.push(tcp);

  const port = await tcp.listen();

  const stored = () => {
    return db.query<{ n: number }, []>('SELECT count(*) AS n FROM event').get()?.n;
  };

  return { db, id, token, tcp, port, stored };
};

export const row = (seq: number, over: Record<string, unknown> = {}) => {
  return {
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
  };
};

export const sender = (opts: { port: number; token?: string; origin?: string }) => {
  return new TcpSender({
    host: '127.0.0.1',
    port: opts.port,
    origin: opts.origin ?? A,
    timeoutMs: 2000,
    tls: { ca: pair.cert },
    ...(opts.token === undefined ? {} : { token: opts.token }),
  });
};

/** A connection written to by hand: `answers` holds the frames read, `closed` resolves when the server is gone. */
export const raw = async (opts: { port: number; tls?: ConnectionOptions }) => {
  const answers: unknown[] = [];
  const closed = Promise.withResolvers<void>();
  const opened = Promise.withResolvers<boolean>();
  let held = Buffer.alloc(0);
  const socket = connect({ host: '127.0.0.1', port: opts.port, ca: pair.cert, ...opts.tls });

  sockets.push(socket);
  socket.once('secureConnect', () => {
    return opened.resolve(true);
  });
  socket.on('error', () => {
    return opened.resolve(false);
  });
  socket.once('close', () => {
    opened.resolve(false);
    closed.resolve();
  });
  socket.on('data', (chunk: Buffer) => {
    held = Buffer.concat([held, chunk]);

    while (held.length >= 4 && held.length >= 4 + held.readUInt32BE(0)) {
      const end = 4 + held.readUInt32BE(0);

      answers.push(JSON.parse(held.subarray(4, end).toString('utf8')));
      held = held.subarray(end);
    }
  });

  const isOpen = await opened.promise;

  const send = (body: unknown): void => {
    const text = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const length = Buffer.alloc(4);

    length.writeUInt32BE(text.length);
    socket.write(Buffer.concat([length, text]));
  };

  return { socket, answers, isOpen, send, closed: closed.promise };
};

/** Waits for `count` frames or the end of the connection. */
export const answered = async (link: Awaited<ReturnType<typeof raw>>, count: number) => {
  const until = Date.now() + 2000;

  while (link.answers.length < count && Date.now() < until && !link.socket.destroyed) {
    // oxlint-disable-next-line no-await-in-loop -- waits for the server
    await Bun.sleep(5);
  }

  return link.answers;
};

export const auth = (token: string) => {
  return { v: 1, op: 'auth', token };
};
