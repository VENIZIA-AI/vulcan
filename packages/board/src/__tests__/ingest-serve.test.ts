import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestHTTP } from '../ingest/http.ts';
import { BOARD_DIST } from './board.helper.ts';
import { IngestRetention } from '../ingest/retention.ts';
import { IngestSweeper } from '../ingest/sweeper.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const CLI = join(import.meta.dir, '../entry/cli.ts');

const A = 'aaaaaaaaaaaaaaaa';

afterAll(removeProjects);

afterEach(() => {
  return IngestServer.stop();
});

/** A folder with a config file; its `data` folder is made by the server. */
const configured = (config: unknown = { data: 'data', http: { port: 0, base: '/ingest' } }) => {
  const root = createProject({ files: {} });
  const file = join(root, 'ingest.json');

  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config), {
    mode: 0o600,
  });

  return { root, file };
};

const batch = {
  v: 1,
  origin: A,
  batch: 1,
  events: [
    {
      seq: 1,
      event: {
        id: 'event-000001',
        ts: '2026-06-01T11:00:00.000Z',
        project: 'ACME',
        actor: 'a',
        type: 'flow',
        summary: 's',
        source: 'cli',
      },
    },
  ],
};

const post = async (opts: { url: string; token?: string; body: string }): Promise<number> => {
  const response = await fetch(opts.url, {
    method: 'POST',
    headers: opts.token === undefined ? {} : { authorization: `Bearer ${opts.token}` },
    body: opts.body,
  });

  await response.arrayBuffer();

  return response.status;
};

/** Starts the server and gives its address; a test that expects a stop calls `IngestServer.start` itself. */
const listening = async (opts: Parameters<typeof IngestServer.start>[0]): Promise<string> => {
  const started = await IngestServer.start(opts);

  expect(started).toBeDefined();

  return started?.url ?? '';
};

/** The status line a server answers a JSON request with, of which only the head is ever sent. */
const headOnly = async (opts: { url: string; path: string }): Promise<string> => {
  const { hostname, port, pathname } = new URL(opts.url);
  const path = `${pathname.replace(/\/$/, '')}${opts.path}`;
  const answered = Promise.withResolvers<string>();
  const timer = setTimeout(() => {
    return answered.resolve('no answer');
  }, 2000);
  const socket = await Bun.connect({
    hostname,
    port: Number(port),
    socket: {
      data: (_socket, data) => {
        return answered.resolve(data.toString().split('\r\n')[0]);
      },
    },
  });

  socket.write(
    `POST ${path} HTTP/1.1\r\nhost: ${hostname}\r\ncontent-type: application/json\r\ncontent-length: 100\r\n\r\n`,
  );

  const line = await answered.promise;

  clearTimeout(timer);
  socket.end();

  return line;
};

/** A port no one listens on now. */
const freePort = async (): Promise<number> => {
  const probe = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => {
      return new Response();
    },
  });
  const { port = 0 } = probe;

  await probe.stop(true);

  return port;
};

/** Runs `vulcan-board ingest ...` and waits for it. */
const command = async (args: string[]) => {
  const child = Bun.spawn({
    cmd: [process.execPath, CLI, 'ingest', ...args],
    cwd: join(import.meta.dir, '../..'),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { out, errors, code };
};

describe('the config of a server', () => {
  test('places the data folder beside the file and fills what it leaves out', () => {
    const { root, file } = configured();

    expect(IngestConfig.read({ file })).toEqual({
      data: join(root, 'data'),
      http: { port: 0, base: '/ingest' },
      retention: { use: true, maxAgeDays: 90, maxBytes: 2 * 1024 * 1024 * 1024 },
      quotaBytes: 256 * 1024 * 1024,
    });
  });

  test('reads retention and the quota as { value, unit }', () => {
    const { file } = configured({
      data: 'd',
      http: { port: 1 },
      retention: {
        use: true,
        maxAge: { value: 36, unit: 'hour' },
        maxSize: { value: 3, unit: 'megabyte' },
      },
      quota: { value: 2, unit: 'kilobyte' },
    });
    const config = IngestConfig.read({ file });

    expect(config.retention).toEqual({ use: true, maxAgeDays: 1.5, maxBytes: 3 * 1024 * 1024 });
    expect(config.quotaBytes).toBe(2048);
  });

  test.each([
    ['not JSON', '{', 'is not a JSON object'],
    ['a key it does not know', { data: 'd', http: { port: 1 }, retnetion: {} }, "'retnetion'"],
    ['a host for http', { data: 'd', http: { port: 1, host: '0.0.0.0' } }, "'http.host'"],
    ['no data folder', { http: { port: 1 } }, 'data'],
    ['no port', { data: 'd', http: {} }, 'http.port'],
    ['a port too high', { data: 'd', http: { port: 70_000 } }, 'http.port'],
    ['a base that is not a path', { data: 'd', http: { port: 1, base: 'x' } }, 'http.base'],
    ['a base with a . segment', { data: 'd', http: { port: 1, base: '/./in' } }, 'http.base'],
    ['a base with a .. segment', { data: 'd', http: { port: 1, base: '/a/../in' } }, 'http.base'],
    ['a base with an empty segment', { data: 'd', http: { port: 1, base: '//in' } }, 'http.base'],
    [
      'no days of retention',
      { data: 'd', http: { port: 1 }, retention: { use: true, maxAge: { value: 0, unit: 'day' } } },
      'retention.maxAge',
    ],
    ['retention with no use', { data: 'd', http: { port: 1 }, retention: {} }, 'retention.use'],
    [
      'limits of a retention that is off',
      {
        data: 'd',
        http: { port: 1 },
        retention: { use: false, maxAge: { value: 9, unit: 'day' } },
      },
      'retention.maxAge',
    ],
    ['a quota that is text', { data: 'd', http: { port: 1 }, quota: '9' }, 'quota'],
    [
      'the earlier retention key',
      { data: 'd', http: { port: 1 }, retention: { use: true, maxAgeDays: 9 } },
      "maxAgeDays' is renamed",
    ],
    [
      'the earlier size key',
      { data: 'd', http: { port: 1 }, retention: { use: true, maxBytes: 9 } },
      "maxBytes' is renamed",
    ],
    [
      'a key that is only on the prototype',
      { data: 'd', http: { port: 1 }, toString: 1 },
      "'toString' is not a key",
    ],
    [
      'a duration with a unit it does not know',
      {
        data: 'd',
        http: { port: 1 },
        retention: { use: true, maxAge: { value: 9, unit: 'week' } },
      },
      'retention.maxAge.unit',
    ],
    [
      'a duration too large to count',
      {
        data: 'd',
        http: { port: 1 },
        retention: { use: true, maxAge: { value: 1e308, unit: 'day' } },
      },
      'at least one day',
    ],
    [
      'a size with a unit it does not know',
      { data: 'd', http: { port: 1 }, quota: { value: 9, unit: 'bit' } },
      'quota.unit',
    ],
    [
      'a size of zero',
      { data: 'd', http: { port: 1 }, quota: { value: 0, unit: 'byte' } },
      'a whole number of bytes',
    ],
    [
      'a size that rounds to no byte',
      { data: 'd', http: { port: 1 }, quota: { value: 0.4, unit: 'byte' } },
      'a whole number of bytes',
    ],
    [
      'a value below zero',
      { data: 'd', http: { port: 1 }, quota: { value: -1, unit: 'byte' } },
      'quota.value',
    ],
    [
      'the earlier quota key',
      { data: 'd', http: { port: 1 }, quotaBytes: 9 },
      "quotaBytes' is renamed",
    ],
  ])('refuses %s', (_name, config, said) => {
    const { file } = configured(config);

    expect(() => {
      return IngestConfig.read({ file });
    }).toThrow(said);
  });
});

describe('the config file', () => {
  test('is refused when others can write it, when it is a link, and when it is no plain file', () => {
    const { root, file } = configured();
    const link = join(root, 'link.json');

    symlinkSync(file, link);
    expect(() => {
      return IngestConfig.read({ file: link });
    }).toThrow('plain file');
    expect(() => {
      return IngestConfig.read({ file: root });
    }).toThrow('plain file');

    chmodSync(file, 0o620);
    expect(() => {
      return IngestConfig.read({ file });
    }).toThrow(`written by others: chmod 600 ${file}`);
  });
});

describe('the data folder of a server', () => {
  test('is refused in a git work tree that does not ignore it', () => {
    const root = createProject({ files: {} });

    Bun.spawnSync(['git', 'init', '-q'], { cwd: root });
    expect(() => {
      return IngestDatabase.open({ folder: join(root, 'data') });
    }).toThrow('work tree');

    writeFileSync(join(root, '.gitignore'), 'data/\n');
    IngestDatabase.open({ folder: join(root, 'data') }).close();
  });
});

describe('the first retention run', () => {
  test('is over before the port opens', async () => {
    const port = await freePort();
    const { file } = configured({ data: 'data', http: { port } });
    const held = Promise.withResolvers<{ rows: number; bytes: number }>();
    const run = spyOn(IngestRetention, 'run').mockImplementation(() => {
      return held.promise;
    });
    const starting = IngestServer.start({ config: IngestConfig.read({ file }) });

    await Bun.sleep(200);
    expect(run).toHaveBeenCalledTimes(1);

    const [refused] = await Promise.allSettled([
      fetch(`http://127.0.0.1:${port}/`, { method: 'POST' }),
    ]);
    expect(refused.status).toBe('rejected');

    held.resolve({ rows: 0, bytes: 0 });
    await starting;

    const status = await post({ url: `http://127.0.0.1:${port}/`, body: '{}' });
    expect(status).toBe(401);
    run.mockRestore();
  });

  test('is told to end by a stop, and the server then never listens', async () => {
    const port = await freePort();
    const { file } = configured({ data: 'data', http: { port } });
    const run = spyOn(IngestRetention, 'run').mockImplementation(async ({ signal }) => {
      while (signal?.aborted === false) {
        await Bun.sleep(5);
      }

      return { rows: 0, bytes: 0 };
    });
    const starting = IngestServer.start({ config: IngestConfig.read({ file }) });

    await Bun.sleep(100);
    await IngestServer.stop();

    const started = await starting;
    expect(started).toBeUndefined();

    const [refused] = await Promise.allSettled([
      fetch(`http://127.0.0.1:${port}/`, { method: 'POST' }),
    ]);
    expect(refused.status).toBe('rejected');
    run.mockRestore();
  });
});

describe('the runs of a sweeper', () => {
  test('come every time and never two at once, and a stop waits for the one in flight', async () => {
    const held = Promise.withResolvers<void>();
    let calls = 0;
    let isStopped = false;
    const sweeper = new IngestSweeper({
      everyMs: 5,
      run: () => {
        calls += 1;

        return calls === 1 ? Promise.resolve() : held.promise;
      },
    });

    await sweeper.start();
    await Bun.sleep(60);
    expect(calls).toBe(2);

    const stopping = sweeper.stop().then(() => {
      isStopped = true;
    });

    await Bun.sleep(20);
    expect(isStopped).toBe(false);

    held.resolve();
    await stopping;
    expect(isStopped).toBe(true);
  });
});

describe('a running server', () => {
  test('takes a batch of a token on 127.0.0.1, and nothing without one', async () => {
    const { root, file } = configured();
    const config = IngestConfig.read({ file });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    let bound: string | undefined;
    const url = await listening({
      config,
      prepare: (app) => {
        bound = app.getServerHost();
      },
    });

    expect(bound).toBe('127.0.0.1');

    expect(url).toStartWith('http://127.0.0.1:');
    expect(url).toEndWith('/ingest');

    const body = JSON.stringify(batch);

    const result = await post({ url, body });
    expect(result).toBe(401);
    const result2 = await post({ url, token, body });
    expect(result2).toBe(200);
    const result3 = await post({ url: `${url}/other`, token, body });
    expect(result3).toBe(404);
    const result4 = await post({ url, token, body: 'x'.repeat(1024 * 1024 + 1) });
    expect(result4).toBe(413);
    const result5 = await post({ url, token, body: 'x'.repeat(3 * 1024 * 1024) });
    expect(result5).toBe(413);
    expect(store.database().query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 1 });
  });

  test.each([
    ['POST', '/ingest/other'],
    ['GET', '/ingest'],
    ['GET', '/doc'],
    ['GET', '/ingest/doc/openapi.json'],
    ['GET', '/health'],
    ['DELETE', '/ingest/flow'],
  ])('answers %s %s with 404 and nothing but the version and status', async (method, path) => {
    const { file } = configured();
    const url = await listening({ config: IngestConfig.read({ file }) });
    const response = await fetch(new URL(path, url), { method });
    const body: unknown = await response.json();

    expect([response.status, body]).toEqual([404, { v: 1, status: 404 }]);
  });

  test.each([['/'], ['/ingest']])(
    'takes the three calls under the base %s, with or without a slash',
    async (base) => {
      const { root, file } = configured({ data: 'data', http: { port: 0, base } });
      const store = IngestDatabase.open({ folder: join(root, 'data') });
      const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
      const url = await listening({ config: IngestConfig.read({ file }) });
      const at = url.replace(/\/$/, '');
      const call = { v: 1, project: 'ACME', origin: A };

      const sent = await post({ url: `${at}/`, token, body: JSON.stringify(batch) });
      expect(sent).toBe(200);

      const numbered = await post({
        url: `${at}/flow`,
        token,
        body: JSON.stringify({ ...call, key: 'VULZ-ACME-TAAAAAAAA' }),
      });
      expect(numbered).toBe(200);

      const registered = await post({
        url: `${at}/flow/register`,
        token,
        body: JSON.stringify({ ...call, numbers: [7] }),
      });
      expect(registered).toBe(200);
    },
  );

  test.each([
    ['/', 401],
    ['/flow', 401],
    ['/flow/register', 401],
    ['/other', 404],
    ['/doc', 404],
  ])('answers %s with %i before any of a JSON body arrives', async (path, status) => {
    const { file } = configured();
    const url = await listening({ config: IngestConfig.read({ file }) });

    const line = await headOnly({ url, path });

    expect(line).toContain(String(status));
  });

  test('says only the version and the status when a route throws', async () => {
    const { file } = configured();
    const url = await listening({ config: IngestConfig.read({ file }) });
    const answer = spyOn(IngestHTTP.prototype, 'answer').mockImplementation(() => {
      return Promise.reject(new Error('a line of a project'));
    });
    const response = await fetch(url, { method: 'POST' });
    const body: unknown = await response.json();

    answer.mockRestore();
    expect([response.status, body]).toEqual([500, { v: 1, status: 500 }]);
  });

  test('is served by the built bundle too, from another working directory', async () => {
    const { root, file } = configured();
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    // Made here and not by the command: what is under test is the bundle that serves.
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });

    store.close();

    const child = Bun.spawn({
      cmd: [process.execPath, BOARD_DIST, 'ingest', 'serve', '--config', file],
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const first = await child.stdout.getReader().read();
    const url = new TextDecoder().decode(first.value).trim();
    const status = await post({ url, token, body: JSON.stringify(batch) });

    child.kill('SIGTERM');

    const code = await child.exited;
    expect([status, code]).toEqual([200, 0]);
  });

  test('removes what is past its days when it starts', async () => {
    const { root, file } = configured();
    const store = IngestDatabase.open({ folder: join(root, 'data') });

    store
      .database()
      .query('INSERT INTO event (line, received_ms) VALUES (?, ?)')
      .run(JSON.stringify(batch.events[0].event), 0);

    await IngestServer.start({ config: IngestConfig.read({ file }) });

    expect(store.database().query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 0 });
  });
});

describe('the retention of a running server', () => {
  const old = JSON.stringify({
    ...batch,
    events: [{ seq: 1, event: { ...batch.events[0].event, type: 'commit' } }],
  });

  test.each([
    ['keeps 365 days', { use: true, maxAge: { value: 36_500, unit: 'day' } }],
    ['is off', { use: false }],
  ])('that %s stores a line older than the default days', async (_name, retention) => {
    const { root, file } = configured({ data: 'data', http: { port: 0 }, retention });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    const url = await listening({ config: IngestConfig.read({ file }) });

    const result = await post({ url, token, body: old });
    expect(result).toBe(200);
    expect(store.database().query('SELECT count(*) AS n FROM event').get()).toEqual({ n: 1 });
  });
});

describe('vulcan board ingest', () => {
  test('adds a token, shown once, lists it without the token and revokes it', async () => {
    const { file } = configured();
    const added = await command(['token', 'add', '--config', file, '--projects', 'ACME,OTHR']);
    const [id, token] = added.out.trim().split(' ');

    expect(added.code).toBe(0);
    expect(token.length).toBeGreaterThan(40);

    const listed = await command(['token', 'list', '--config', file]);

    expect(listed.out).toContain(`${id} ACME,OTHR`);
    expect(listed.out).not.toContain(token);

    const revoked = await command(['token', 'revoke', id, '--config', file]);

    expect(revoked.code).toBe(0);

    const again = await command(['token', 'revoke', id, '--config', file]);

    expect(again.code).toBe(1);

    const after = await command(['token', 'list', '--config', file]);

    expect(after.out).toContain('revoked');
  });

  test.each([
    ['no action', []],
    ['an action it does not know', ['start']],
    ['serve with no config', ['serve']],
    ['a token with no projects', ['token', 'add', '--config', 'x.json']],
    ['a project that is no key', ['token', 'add', '--config', 'x.json', '--projects', 'acme']],
    ['a flag it does not know', ['serve', '--config', 'x.json', '--host', '0.0.0.0']],
  ])('exits 2 on %s', async (_name, args) => {
    const result = await command(args);

    expect(result.code).toBe(2);
    expect(result.errors).toContain('usage: vulcan board ingest');
  });

  test('exits 1 on a config it cannot use, and says why', async () => {
    const { file } = configured({ data: 'd', http: { port: -1 } });
    const result = await command(['serve', '--config', file]);

    expect(result.code).toBe(1);
    expect(result.errors).toContain('http.port');
  });

  test('serves until it is told to stop', async () => {
    const { file } = configured();
    const child = Bun.spawn({
      cmd: [process.execPath, CLI, 'ingest', 'serve', '--config', file],
      cwd: join(import.meta.dir, '../..'),
      stdout: 'pipe',
      stderr: 'inherit',
    });
    const first = await child.stdout.getReader().read();
    const url = new TextDecoder().decode(first.value).trim();

    const result2 = await post({ url, body: '{}' });
    expect(result2).toBe(401);

    child.kill('SIGTERM');

    const result3 = await child.exited;
    expect(result3).toBe(0);
  });
});
