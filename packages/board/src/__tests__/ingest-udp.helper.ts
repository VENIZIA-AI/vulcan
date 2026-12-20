import { ApplicationError, Execution } from '@venizia/ignis-helpers';
import { DurationUnits } from '@venizia/ignis-helpers/common';
import { createSocket } from 'node:dgram';
import type { Socket } from 'node:dgram';
import { join } from 'node:path';
import { createProject } from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { UdpHandshake } from '../../../cli/src/transports/udp-handshake.ts';
import { UdpSender } from '../../../cli/src/transports/udp-sender.ts';
import type { UdpSession } from '../../../cli/src/transports/udp-session.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';
import { IngestUdp } from '../ingest/udp.ts';

/** The longest an answer that must come is waited for: under a test's own time limit, far over a slow machine. */
const REPLY_MS = 4000;

/** How long no answer has to come for a datagram to count as unanswered. */
const SILENCE_MS = 200;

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
  const pendingClosers = closing.splice(0);

  for (const one of pendingClosers) {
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

  const stored = () => {
    return db.query<{ n: number }, []>('SELECT count(*) AS n FROM event').get()?.n;
  };

  return { db, id, token, udp, port, serverKey, stored };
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

  socket.bind(0, '127.0.0.1', () => {
    return ready.resolve();
  });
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
  back.on('message', (datagram) => {
    return front.send(datagram, client, '127.0.0.1');
  });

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

export const long = (seq: number, over: Record<string, unknown> = {}) => {
  return row(seq, { summary: 'x'.repeat(4000), ...over });
};

/** A client driven by hand over the handshake of the real one. */
export const byHand = async (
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

  const wait = async (sent: {
    datagram: Buffer;
    from: Socket;
    ms: number;
  }): Promise<Record<string, unknown> | undefined> => {
    const { datagram, from, ms } = sent;
    const answered = Promise.withResolvers<Record<string, unknown>>();

    const read = (reply: Buffer): void => {
      const opened = session.open({ datagram: reply });

      if (opened !== undefined) {
        answered.resolve(JSON.parse(opened.plaintext.subarray(1).toString('utf8')));
      }
    };

    from.on('message', read);
    from.send(datagram, server.port, '127.0.0.1');

    let body: Record<string, unknown> | undefined;

    try {
      const result = await Execution.withTimeout({
        call: () => {
          return answered.promise;
        },
        timeout: { value: ms, unit: DurationUnits.MILLISECOND },
      });
      body = result;
    } catch (error) {
      // The time ran out: no answer came, which is what `unheard` asserts. Anything else is a failure.
      if (!ApplicationError.isApplicationError(error)) {
        throw error;
      }
    }

    from.off('message', read);

    return body;
  };

  /** What the ack of `datagram` sent from `from` says, as soon as it comes; `undefined` when none does. */
  const say = (datagram: Buffer, from: Socket = socket) => {
    return wait({ datagram, from, ms: REPLY_MS });
  };

  /** For a datagram that must get no ack: what came back all the same, in the time one is given to. */
  const unheard = (datagram: Buffer, from: Socket = socket) => {
    return wait({ datagram, from, ms: SILENCE_MS });
  };

  /** The status of that ack. */
  const ask = async (datagram: Buffer, from?: Socket) => {
    const body = await say(datagram, from);

    return body?.['status'];
  };

  if (!opts.isSilent) {
    await ask(sealed(1, { v: 1, token: server.token, pad: '0'.repeat(80) }));
  }

  const events = (batch: number, event: unknown = {}): Buffer => {
    return sealed(2, { v: 1, origin: A, batch, events: [{ seq: batch, event }] });
  };

  /** One part of a long event, which the server holds until the rest comes. */
  const part = (batch: number, origin: string = A): Buffer => {
    return sealed(2, {
      v: 1,
      origin,
      batch,
      part: {
        seq: batch,
        project: 'ACME',
        id: 'event-long-0001',
        index: batch,
        of: 5,
        round: 1,
        data: Buffer.alloc(704, 'x').toString('base64'),
      },
    });
  };

  return { say, ask, unheard, events, part, sealed };
};
