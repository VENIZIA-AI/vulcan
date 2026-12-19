import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, existsSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { ServerKey } from '../../../cli/src/transports/server-key.ts';
import { IngestCommand } from '../commands/ingest.command.ts';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestServer } from '../ingest/server.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';
import { BOARD_DIST } from './board.helper.ts';
import { A, cleanUp, row, sender } from './ingest-udp.helper.ts';

afterAll(removeProjects);

afterEach(cleanUp);

describe('the key of a udp server', () => {
  const file = () => {
    return join(createProject({ files: {} }), 'udp.key');
  };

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

    expect(() => {
      return IngestUdpKey.make({ file: key });
    }).toThrow('is there already');
  });

  // Root writes wherever it likes, so the folder cannot be closed to it.
  test.skipIf(process.getuid?.() === 0)('says why when its folder takes no file', () => {
    const folder = createProject({ files: {} });

    chmodSync(folder, 0o500);

    const make = () => {
      return IngestUdpKey.make({ file: join(folder, 'udp.key') });
    };

    expect(make).toThrow('EACCES');
    chmodSync(folder, 0o700);
  });

  test.each([
    [
      'its group can read',
      (key: string) => {
        return chmodSync(key, 0o640);
      },
      'chmod 600',
    ],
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

    expect(() => {
      return IngestUdpKey.load({ file: key });
    }).toThrow(message);
  });

  test('is not loaded through a link', () => {
    const key = file();

    IngestUdpKey.make({ file: key });
    symlinkSync(key, `${key}.link`);

    expect(() => {
      return IngestUdpKey.load({ file: `${key}.link` });
    }).toThrow('is a link');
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
    const out = spyOn(process.stdout, 'write').mockImplementation(() => {
      return true;
    });
    const err = spyOn(process.stderr, 'write').mockImplementation(() => {
      return true;
    });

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
    const { root, file } = configured(udp, { quota: { value: 250, unit: 'byte' } });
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

  test('writes an IPv6 host as a URL writes it', async () => {
    const { root, file } = configured({ ...udp, host: '::1' });

    IngestUdpKey.make({ file: join(root, 'udp.key') });

    const started = await IngestServer.start({ config: IngestConfig.read({ file }) });

    expect(started?.udp).toStartWith('udp://[::1]:');
  });

  test.each([
    ['a name for a host', { ...udp, host: 'localhost' }],
    ['no key', { host: '127.0.0.1', port: 0 }],
    ['a key it does not know', { ...udp, certificate: 'c.pem' }],
    ['no port', { host: '127.0.0.1', key: 'udp.key' }],
  ])('is refused with %s', (_, section) => {
    const { file } = configured(section);

    expect(() => {
      return IngestConfig.read({ file });
    }).toThrow('udp');
  });
});
