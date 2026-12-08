import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { certificate } from '../../../cli/src/__tests__/helpers/certificate.helper.ts';
import { hermeticEnv } from '../../../cli/src/__tests__/helpers/hermetic.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { runCli } from '../../../cli/src/__tests__/helpers/run.helper.ts';
import { EventLog, EventStore } from '../../../cli/src/events/index.ts';
import { ActiveTransports } from '../../../cli/src/transports/active.ts';
import { UdpConstants } from '../../../cli/src/transports/constants.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';

const CLI = join(import.meta.dir, '../../../cli/src/entry/cli.ts');
/** More than one batch of a stream, and one event too long for a datagram, in characters of more than one byte. */
const SHORT = 250;
const LONG = 'é€𝄞'.repeat(900);

const fronts: { stop: (force: boolean) => Promise<void> }[] = [];

afterAll(async () => {
  for (const front of fronts.splice(0)) {
    await front.stop(true);
  }

  await IngestServer.stop();
  await removeProjects();
});
setDefaultTimeout(60_000);

const pair = await certificate();

/** A server with all three listeners, and in front of its http port the TLS a proxy gives it. */
const serve = async () => {
  const folder = createProject({ files: {} });
  const file = join(folder, 'ingest.json');

  chmodSync(join(pair.dir, 'k.pem'), 0o600);

  const serverKey = IngestUdpKey.make({ file: join(folder, 'udp.key') });
  const tls = { certificate: join(pair.dir, 'c.pem'), key: join(pair.dir, 'k.pem') };

  writeFileSync(
    file,
    JSON.stringify({
      data: 'data',
      http: { port: 0 },
      tcp: { host: '127.0.0.1', port: 0, ...tls },
      udp: { host: '127.0.0.1', port: 0, key: 'udp.key' },
    }),
    { mode: 0o600 },
  );

  const started = await IngestServer.start({ config: IngestConfig.read({ file }) });
  const target = new URL(started?.url ?? '');
  const front = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    tls: { cert: pair.cert, key: pair.key },
    fetch: async (request) => {
      const body = await request.arrayBuffer();
      const url = new URL(request.url);

      return fetch(`${target.origin}${url.pathname}`, {
        method: request.method,
        headers: request.headers,
        body,
      });
    },
  });

  fronts.push(front);

  const db = IngestDatabase.open({ folder: join(folder, 'data') }).database();

  const portOf = (address: string | undefined) => Number(new URL(address ?? '').port);

  return {
    db,
    serverKey,
    httpPort: front.port,
    tcpPort: portOf(started?.tcp),
    udpPort: portOf(started?.udp),
  };
};

/** A synced project that ships to one destination of the server with the token in its profile. */
const client = (opts: {
  tracked: Record<string, unknown>;
  local: (secret: { file: string }) => Record<string, unknown>;
  token: string;
}) => {
  const root = createProject({
    files: {
      'package.json': '{ "name": "acme" }\n',
      '.configs/vulcan.config.mts': `export default ${JSON.stringify({ project: { name: 'acme', key: 'ACME' }, board: { events: { hooks: { use: true }, transports: [opts.tracked] } } })};\n`,
    },
  });
  const env = hermeticEnv();
  const synced = runCli({ args: ['project', 'sync'], cwd: root, env });

  expect(synced.code, synced.stderr).toBe(0);
  mkdirSync(join(root, '.agents/local/secrets'), { recursive: true });
  writeFileSync(join(root, '.agents/local/secrets/t'), opts.token, { mode: 0o600 });
  writeFileSync(join(root, '.agents/local/ca.pem'), pair.cert);
  writeFileSync(
    join(root, '.agents/local/profile.json'),
    JSON.stringify({
      schemaVersion: 1,
      board: {
        events: {
          transports: { central: opts.local({ file: '.agents/local/secrets/t' }) },
        },
      },
    }),
  );

  const write = (summaries: string[]): void => {
    using store = EventStore.open({ root });

    store.append({
      project: 'ACME',
      events: summaries.map((summary) =>
        EventLog.build({
          type: 'commit',
          actor: 'a',
          source: 'cli',
          summary,
          // Each text is cut to its own length, so a long line takes several of them.
          ...(summary === LONG ? { why: LONG, context: LONG, next: LONG } : {}),
        }),
      ),
      transports: ActiveTransports.read({ root }),
    });
  };

  const read = <TRow>(sql: string): TRow[] => {
    using db = new Database(join(root, '.agents/local/vulz.db'));

    return db.query<TRow, []>(sql).all();
  };

  /** Runs the shipper until `isDone`, or until it leaves by itself. */
  const ship = async (isDone: () => boolean): Promise<number | 'stopped'> => {
    const child = Bun.spawn([process.execPath, CLI, 'event', 'ship', 'central'], {
      cwd: root,
      env,
      stdout: 'ignore',
      stderr: 'inherit',
    });
    const until = Date.now() + 30_000;

    while (child.exitCode === null && Date.now() < until && !isDone()) {
      await Bun.sleep(50);
    }

    const { exitCode } = child;

    child.kill();
    await child.exited;

    return exitCode ?? 'stopped';
  };

  const isShipped = (): boolean => {
    const [state] = read<{ left: number }>(
      "SELECT (SELECT max(seq) FROM event) - acked_seq AS left FROM ship_cursor WHERE transport = 'central'",
    );

    return state?.left === 0;
  };

  /** A shipper that was killed leaves its lock behind. */
  const unlock = () => read('DELETE FROM shipper_lock');

  return { write, read, ship, isShipped, unlock };
};

const ENTRIES = {
  http: (server: { httpPort: number | undefined }) => ({
    tracked: {
      type: 'http',
      url: `https://127.0.0.1:${server.httpPort}/`,
      tls: { ca: { file: '.agents/local/ca.pem' } },
    },
    local: (secret: { file: string }) => ({
      type: 'http',
      use: true,
      token: { use: true, secret, sendTo: '127.0.0.1' },
    }),
  }),
  tcp: (server: { tcpPort: number }) => ({
    tracked: {
      type: 'tcp',
      host: '127.0.0.1',
      port: server.tcpPort,
      tls: { ca: { file: '.agents/local/ca.pem' } },
    },
    local: (secret: { file: string }) => ({
      type: 'tcp',
      use: true,
      token: { use: true, secret, sendTo: '127.0.0.1' },
    }),
  }),
  udp: (server: { udpPort: number; serverKey: string }) => ({
    tracked: { type: 'udp', host: '127.0.0.1', port: server.udpPort, family: 'ip4' },
    local: (secret: { file: string }) => ({
      type: 'udp',
      use: true,
      token: secret,
      sendTo: '127.0.0.1',
      serverKey: server.serverKey,
    }),
  }),
};

describe('vulcan event ship against an ingest server', () => {
  test.each(['http', 'tcp', 'udp'] as const)(
    'over %s stores every event once, then halts when the token is revoked',
    async (type) => {
      const server = await serve();
      const { id, token } = IngestTokens.add({ db: server.db, projects: ['ACME'] });
      const entry = ENTRIES[type](server);
      const one = client({
        tracked: { name: 'central', use: true, ...entry.tracked },
        local: entry.local,
        token,
      });
      // As written out again by the server, a line holds the same event.
      const eventsOf = (rows: { line: string }[]) =>
        rows.map((row) => JSON.stringify(JSON.parse(row.line))).toSorted();
      const stored = () =>
        eventsOf(server.db.query<{ line: string }, []>('SELECT line FROM event').all());
      const summaries = [...Array.from({ length: SHORT }, (_, at) => `event ${at}`), LONG];

      one.write(summaries);

      const written = eventsOf(one.read<{ line: string }>('SELECT line FROM event'));
      const longest = Math.max(...written.map((line) => Buffer.byteLength(line)));
      const first = await one.ship(one.isShipped);

      expect(first).toBe('stopped');
      expect(one.isShipped()).toBe(true);
      // Longer than a datagram, so over udp it goes in parts.
      expect(longest).toBeGreaterThan(UdpConstants.MAX_DATAGRAM_BYTES);
      expect(written).toHaveLength(summaries.length);
      expect(stored()).toEqual(written);
      expect(one.read('SELECT seq, reason FROM ship_dead')).toEqual([]);

      IngestTokens.revoke({ db: server.db, id });
      one.write(['after the revoke']);
      one.unlock();

      const refused = await one.ship(() => false);

      // The code of a locked cursor too, so the halt itself is read.
      expect(refused).toBe(1);
      expect(
        one.read(
          'SELECT halted_fingerprint IS NOT NULL AS halted, last_error AS error FROM ship_cursor',
        ),
      ).toEqual([{ halted: 1, error: expect.stringContaining('401') }]);
      expect(stored()).toHaveLength(summaries.length);
    },
  );
});
