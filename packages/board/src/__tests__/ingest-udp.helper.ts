import { createSocket } from 'node:dgram';
import type { Socket } from 'node:dgram';
import { join } from 'node:path';
import { createProject } from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { UdpSender } from '../../../cli/src/transports/udp-sender.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';
import { IngestUdp } from '../ingest/udp.ts';

export const A = 'aaaaaaaaaaaaaaaa';
export const B = 'bbbbbbbbbbbbbbbb';
export const TIMERS = {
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

export const cleanUp = async (): Promise<void> => {
  for (const one of closing.splice(0)) {
    one.close();
  }

  await IngestServer.stop();
};

/** A listener on a port of its own over a database and a key of its own, with one token for `ACME`. */
export const listen = async (opts: { quotaBytes?: number; host?: string } = {}) => {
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

export const row = (seq: number, over: Record<string, unknown> = {}) => ({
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

export const sender = (opts: {
  port: number;
  serverKey: string;
  token: string;
  origin?: string;
}) => {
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

export const bound = async (): Promise<Socket> => {
  const socket = createSocket('udp4');
  const ready = Promise.withResolvers<void>();

  socket.bind(0, '127.0.0.1', () => ready.resolve());
  await ready.promise;
  closing.push(socket);

  return socket;
};

/** Stands between a client and the server, and keeps what the client sent. */
export const relay = async (opts: { port: number }) => {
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
export const heard = async (opts: { port: number; datagrams: Buffer[] }): Promise<number> => {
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

export const long = (seq: number, over: Record<string, unknown> = {}) =>
  row(seq, { summary: 'x'.repeat(4000), ...over });
