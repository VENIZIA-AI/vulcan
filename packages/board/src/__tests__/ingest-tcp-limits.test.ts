import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { certificate } from '../../../cli/src/__tests__/helpers/certificate.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestAddress } from '../ingest/address.ts';
import { IngestBatches } from '../ingest/batches.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestNumbers } from '../ingest/numbers.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTcp } from '../ingest/tcp.ts';
import { IngestTokens } from '../ingest/tokens.ts';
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

const NOTHING = { sockets: 0, sources: 0, tokens: 0 };

const framed = (body: unknown): Buffer => {
  const text = Buffer.from(JSON.stringify(body));
  const length = Buffer.alloc(4);

  length.writeUInt32BE(text.length);

  return Buffer.concat([length, text]);
};

const batchOf = (batch: number, over: Record<string, unknown> = {}) => {
  return {
    v: 1,
    origin: A,
    batch,
    events: [{ seq: batch, event: JSON.parse(row(batch, over).line) }],
  };
};

/** A listener not yet started, over a certificate of its own. */
const unstarted = async (
  spoil: (dir: string) => { certificate?: string; clientCa?: string; key?: string },
) => {
  const own = await certificate();
  const db = IngestDatabase.open({
    folder: join(createProject({ files: {} }), 'data'),
  }).database();

  chmodSync(join(own.dir, 'k.pem'), 0o600);

  return new IngestTcp({
    config: {
      host: '127.0.0.1',
      port: 0,
      certificate: join(own.dir, 'c.pem'),
      key: join(own.dir, 'k.pem'),
      perSource: 8,
      ...spoil(own.dir),
    },
    db,
    batches: new IngestBatches({ db }),
  });
};

describe('a refused connection', () => {
  /** A client that never closes its side. Sends `first`; resolves when the server has ended its own. */
  const held = async (opts: { port: number; first: Buffer[] }): Promise<void> => {
    const ended = Promise.withResolvers<void>();

    await Bun.connect({
      hostname: '127.0.0.1',
      port: opts.port,
      allowHalfOpen: true,
      tls: { ca: pair.cert },
      socket: {
        data: () => {},
        end: () => {
          return ended.resolve();
        },
        error: () => {},
        handshake: (socket) => {
          for (const one of opts.first) {
            socket.write(one);
          }
        },
        close: () => {
          return ended.resolve();
        },
      },
    });

    return ended.promise;
  };

  test.each([
    [
      'a wrong token',
      (_: string) => {
        return [framed(auth('nope'))];
      },
    ],
    [
      'a bad frame after the token',
      (token: string) => {
        return [framed(auth(token)), framed('x')];
      },
    ],
  ])('is gone soon after %s, though its client holds on, and holds no place', async (_, first) => {
    const server = await listen();

    await held({ port: server.port, first: first(server.token) });

    // The server destroys what its client keeps open 1 s after the answer.
    const deadline = Date.now() + 2500;

    while (
      Date.now() < deadline &&
      Object.values(server.tcp.counts()).some((count) => {
        return count > 0;
      })
    ) {
      await Bun.sleep(20);
    }

    expect(server.tcp.counts()).toEqual(NOTHING);
  });

  test('is still read by a client that was sending a large batch with no token', async () => {
    const server = await listen();
    const rows = Array.from({ length: 80 }, (_, at) => {
      return row(at + 1, { summary: 'x'.repeat(8000) });
    });

    const sent = await sender({ port: server.port }).send({ rows });

    expect(sent).toMatchObject({ status: 'halt' });
    expect(server.stored()).toBe(0);
  });
});

describe('what the first frames may be', () => {
  test('401 by a length over the auth cap alone, none at the cap', async () => {
    const server = await listen();
    const over = await raw(server);
    const at = await raw(server);

    over.socket.write(Buffer.from([0x00, 0x00, 0x10, 0x01]));
    at.socket.write(Buffer.from([0x00, 0x00, 0x10, 0x00]));

    const answers = await answered(over, 1);
    await Bun.sleep(100);
    expect(answers).toEqual([{ v: 1, status: 401 }]);
    expect(at.answers).toEqual([]);
  });

  test('the token and a batch in one write', async () => {
    const server = await listen();
    const link = await raw(server);

    link.socket.write(Buffer.concat([framed(auth(server.token)), framed(batchOf(1))]));

    const answers = await answered(link, 2);
    expect(answers).toMatchObject([{ status: 200 }, { status: 200, batch: 1 }]);
    expect(server.stored()).toBe(1);
  });

  test('a wrong token with a batch behind it is one 401 and nothing stored', async () => {
    const server = await listen();
    const link = await raw(server);

    link.socket.write(Buffer.concat([framed(auth('nope')), framed(batchOf(1))]));
    await link.closed;

    expect(link.answers).toEqual([{ v: 1, status: 401 }]);
    expect(server.stored()).toBe(0);
  });

  test('503 when a length it began does not arrive in time', async () => {
    const server = await listen({ limits: { frameMs: 100 } });
    const link = await raw(server);

    link.send(auth(server.token));
    await answered(link, 1);
    link.socket.write(Buffer.from([0x00, 0x00]));

    const answers = await answered(link, 2);
    expect(answers[1]).toEqual({ v: 1, status: 503 });
  });
});

describe('a token on a connection it holds', () => {
  test.each([
    ['a batch', batchOf(2)],
    ['a frame that is no batch', { v: 1 }],
  ])('once revoked, %s is 401', async (_, next) => {
    const server = await listen();
    const link = await raw(server);

    link.send(auth(server.token));
    link.send(batchOf(1));
    await answered(link, 2);
    IngestTokens.revoke({ db: server.db, id: server.id });
    link.send(next);

    const answers = await answered(link, 3);
    expect(
      answers.map((one) => {
        return Reflect.get(Object(one), 'status');
      }),
    ).toEqual([200, 200, 401]);
  });

  test('a client behind on a moved number is told to try again, and nothing is stored', async () => {
    const server = await listen();

    IngestNumbers.register({ db: server.db, project: 'ACME', origin: B, numbers: [1] });
    IngestNumbers.register({ db: server.db, project: 'ACME', origin: A, numbers: [1] });

    const sent = await sender(server).send({ rows: [row(1, { flowId: 'VULZ-ACME-1' })] });

    expect(sent).toMatchObject({ status: 'retry' });
    expect(server.stored()).toBe(0);
  });

  test('a client past the places of its token is told to try again', async () => {
    const server = await listen({ limits: { perToken: 1 } });
    const first = await raw(server);

    first.send(auth(server.token));
    await answered(first, 1);

    const sent = await sender(server).send({ rows: [row(1)] });

    expect(sent).toMatchObject({ status: 'retry' });
  });
});

describe('where connections come from', () => {
  const sourceOf = (address: string) => {
    return IngestAddress.sourceOf({ address });
  };

  test('one IPv4 address is one source however it is written, and one /64 is one source', () => {
    expect(sourceOf('::ffff:10.0.0.1')).toBe(sourceOf('10.0.0.1'));
    expect(sourceOf('10.0.0.2')).not.toBe(sourceOf('10.0.0.1'));
    expect(sourceOf('2001:db8:1:2:aaaa::1')).toBe(sourceOf('2001:db8:1:2:bbbb::2'));
    expect(sourceOf('2001:db8:1:3::1')).not.toBe(sourceOf('2001:db8:1:2::1'));
    expect(sourceOf('fe80::1%eth0')).toBe(sourceOf('fe80::2'));
  });
});

describe('an address in bytes', () => {
  test.each([
    ['127.0.0.1', '00000000000000000000ffff7f000001'],
    ['::ffff:127.0.0.1', '00000000000000000000ffff7f000001'],
    ['::1', '00000000000000000000000000000001'],
    ['fe80::1%eth0', 'fe800000000000000000000000000001'],
    ['2001:db8::2:1', '20010db8000000000000000000020001'],
    ['2001:db8:1:2:3:4:5:6', '20010db8000100020003000400050006'],
    ['::', '00000000000000000000000000000000'],
  ])('reads %s as the same 16 bytes whichever way it is written', (address, hex) => {
    expect(IngestAddress.bytesOf({ address }).toString('hex')).toBe(hex);
  });
});

describe('a start that fails, or is stopped', () => {
  test('a listener closed while it starts resolves, with no port', async () => {
    const tcp = await unstarted(() => {
      return {};
    });
    const started = tcp.listen();

    await tcp.close();

    const port = await Promise.race([
      started,
      Bun.sleep(2000).then(() => {
        return 'pending';
      }),
    ]);
    expect(port).toBe(0);
  });

  /** A config with a fixed http port, so a test can ask whether it was let go. */
  const configured = async (listeners: Record<string, unknown>) => {
    const free = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => {
        return new Response('');
      },
    });
    const { port = 0 } = free;

    await free.stop(true);

    const root = createProject({ files: {} });
    const file = join(root, 'ingest.json');

    chmodSync(join(pair.dir, 'k.pem'), 0o600);
    writeFileSync(file, JSON.stringify({ data: 'data', http: { port }, ...listeners }), {
      mode: 0o600,
    });

    // The log of an open database: the last connection to close removes it.
    return { file, port, wal: join(root, 'data', 'ingest.db-wal') };
  };

  const good = {
    host: '127.0.0.1',
    port: 0,
    certificate: join(pair.dir, 'c.pem'),
    key: join(pair.dir, 'k.pem'),
  };

  test.each([
    [
      'the tcp certificate is missing',
      () => {
        return { tcp: { ...good, certificate: 'missing.pem' } };
      },
    ],
    [
      'the tcp port is taken',
      (taken: number) => {
        return { tcp: { ...good, port: taken } };
      },
    ],
    [
      'the udp key, opened last, is missing',
      () => {
        return { tcp: good, udp: { host: '127.0.0.1', port: 0, key: 'missing.key' } };
      },
    ],
  ])(
    'a start that fails because %s leaves the http port free and the database closed',
    async (_, spoil) => {
      const holder = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => {} } });
      const { file, port, wal } = await configured(spoil(holder.port));

      const [started] = await Promise.allSettled([
        IngestServer.start({ config: IngestConfig.read({ file }) }),
      ]);
      const again = Bun.serve({
        port,
        hostname: '127.0.0.1',
        fetch: () => {
          return new Response('');
        },
      });

      holder.stop(true);
      await again.stop(true);
      expect(started.status).toBe('rejected');
      expect(existsSync(wal)).toBe(false);
    },
  );

  test('a database that is open has its log, which a stop removes', async () => {
    const { file, wal } = await configured({ tcp: good });

    await IngestServer.start({ config: IngestConfig.read({ file }) });

    const isOpen = existsSync(wal);

    await IngestServer.stop();
    expect([isOpen, existsSync(wal)]).toEqual([true, false]);
  });

  test('an IPv6 host is written as a URL writes it', async () => {
    const root = createProject({ files: {} });
    const file = join(root, 'ingest.json');

    chmodSync(join(pair.dir, 'k.pem'), 0o600);
    writeFileSync(
      file,
      JSON.stringify({
        data: 'data',
        http: { port: 0 },
        tcp: {
          host: '::1',
          port: 0,
          certificate: join(pair.dir, 'c.pem'),
          key: join(pair.dir, 'k.pem'),
        },
      }),
      { mode: 0o600 },
    );

    const started = await IngestServer.start({ config: IngestConfig.read({ file }) });

    expect(started?.tcp).toStartWith('tcp://[::1]:');
  });
});

describe('the TLS files', () => {
  const put = (dir: string, content: string): string => {
    const file = join(dir, 'spoilt.pem');

    writeFileSync(file, content);

    return file;
  };

  test.each([
    [
      'an empty client CA',
      (dir: string) => {
        return { clientCa: put(dir, '') };
      },
      'no certificate',
    ],
    [
      'a client CA that is no PEM',
      (dir: string) => {
        return { clientCa: put(dir, 'x') };
      },
      'no certificate',
    ],
    [
      'a folder for a client CA',
      (dir: string) => {
        return { clientCa: dir };
      },
      'not a file',
    ],
    [
      'an empty certificate',
      (dir: string) => {
        return { certificate: put(dir, '') };
      },
      'no certificate',
    ],
    [
      'a certificate of more than 1 MiB',
      (dir: string) => {
        const file = put(dir, '');

        truncateSync(file, 2 * 1024 * 1024);

        return { certificate: file };
      },
      'longer than',
    ],
    [
      'a pipe for a certificate',
      (dir: string) => {
        const file = join(dir, 'pipe.pem');

        Bun.spawnSync(['mkfifo', file]);

        return { certificate: file };
      },
      'not a file',
    ],
  ])('stop the start with %s', async (_, spoil, message) => {
    const tcp = await unstarted(spoil);

    const [started] = await Promise.allSettled([tcp.listen()]);

    expect(started.status).toBe('rejected');
    expect(String(Reflect.get(started, 'reason'))).toContain(message);
  });

  test.each([
    ['its owner alone', 0o600, 'fulfilled' as const],
    ['its group too', 0o640, 'rejected' as const],
  ])('follow a link to a key of %s', async (_, mode, status) => {
    const tcp = await unstarted((dir) => {
      chmodSync(join(dir, 'k.pem'), mode);
      symlinkSync(join(dir, 'k.pem'), join(dir, 'link.pem'));

      return { key: join(dir, 'link.pem') };
    });

    const [started] = await Promise.allSettled([tcp.listen()]);

    await tcp.close();
    expect(started.status).toBe(status);
  });

  test('let in the client of a certificate its client CA signed, and no other', async () => {
    const mine = await certificate();
    const other = await certificate();
    const server = await listen({ clientCa: join(mine.dir, 'c.pem') });

    const good = await raw({ port: server.port, tls: { cert: mine.cert, key: mine.key } });
    good.send(auth(server.token));
    const bad = await raw({ port: server.port, tls: { cert: other.cert, key: other.key } });
    bad.send(auth(server.token));

    const answers = await answered(good, 1);
    await bad.closed;
    expect(answers).toEqual([{ v: 1, status: 200 }]);
    expect(bad.answers).toEqual([]);
  });
});
