import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const CLI = join(import.meta.dir, '../entry/cli.ts');
const A = 'aaaaaaaaaaaaaaaa';

afterAll(removeProjects);
afterEach(() => IngestServer.stop());

/** A folder with a config file; its `data` folder is made by the server. */
const configured = (config: unknown = { data: 'data', http: { port: 0, base: '/ingest' } }) => {
  const root = createProject({ files: {} });
  const file = join(root, 'ingest.json');

  writeFileSync(file, typeof config === 'string' ? config : JSON.stringify(config));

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

  test.each([
    ['not JSON', '{', 'is not a JSON object'],
    ['a key it does not know', { data: 'd', http: { port: 1 }, retnetion: {} }, "'retnetion'"],
    ['a host for http', { data: 'd', http: { port: 1, host: '0.0.0.0' } }, "'http.host'"],
    ['no data folder', { http: { port: 1 } }, 'data'],
    ['no port', { data: 'd', http: {} }, 'http.port'],
    ['a port too high', { data: 'd', http: { port: 70_000 } }, 'http.port'],
    ['a base that is not a path', { data: 'd', http: { port: 1, base: 'x' } }, 'http.base'],
    [
      'no days of retention',
      { data: 'd', http: { port: 1 }, retention: { use: true, maxAgeDays: 0 } },
      'retention.maxAgeDays',
    ],
    ['retention with no use', { data: 'd', http: { port: 1 }, retention: {} }, 'retention.use'],
    [
      'limits of a retention that is off',
      { data: 'd', http: { port: 1 }, retention: { use: false, maxAgeDays: 9 } },
      'retention.maxAgeDays',
    ],
    ['a quota that is text', { data: 'd', http: { port: 1 }, quotaBytes: '9' }, 'quotaBytes'],
  ])('refuses %s', (_name, config, said) => {
    const { file } = configured(config);

    expect(() => IngestConfig.read({ file })).toThrow(said);
  });
});

describe('a running server', () => {
  test('takes a batch of a token on 127.0.0.1, and nothing without one', async () => {
    const { root, file } = configured();
    const config = IngestConfig.read({ file });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    const { url } = await IngestServer.start({ config });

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
    ['keeps 365 days', { use: true, maxAgeDays: 36_500 }],
    ['is off', { use: false }],
  ])('that %s stores a line older than the default days', async (_name, retention) => {
    const { root, file } = configured({ data: 'data', http: { port: 0 }, retention });
    const store = IngestDatabase.open({ folder: join(root, 'data') });
    const { token } = IngestTokens.add({ db: store.database(), projects: ['ACME'] });
    const { url } = await IngestServer.start({ config: IngestConfig.read({ file }) });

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
