import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  line,
  sampleLines,
  writeEvent,
  writeEvents,
} from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { CapturedStderr } from '../../../cli/src/__tests__/helpers/stderr.helper.ts';
import { BoardServe } from '../../../cli/src/board/common/index.ts';
import { VULCAN_VERSION } from '../../../cli/src/common/paths.ts';
import { EventStore } from '../../../cli/src/events/store.ts';
import { BoardCommand } from '../commands/board.command.ts';
import { BoardServer } from '../server/server.ts';
import { BOARD_DIST } from './board.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start({ processWrites: true });
});

afterAll(removeProjects);

afterEach(() => {
  return BoardServer.stop();
});

const HOSTNAME = BoardServe.DEFAULT_HOSTNAME;

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

const projectWithLog = (): { root: string; dir: string } => {
  const root = createProject({
    files: { '.agents/local/vulcan.manifest.json': '{}', '.git/HEAD': 'ref: refs/heads/x\n' },
  });
  const dir = join(root, '.agents/local');

  writeEvents({ root, events: sampleLines() });

  return { root, dir };
};

const SINCE = Date.parse('2026-11-01');

const startOn = (opts: { root: string; dir: string; port: number; maxSnapshotBytes?: number }) => {
  return BoardServer.start({
    root: realpathSync(opts.root),
    dir: opts.dir,
    collect: () => {
      return BoardCommand.collect({
        root: opts.root,
        since: SINCE,
        args: { repos: [], noGithub: true },
      });
    },
    port: opts.port,
    ...(opts.maxSnapshotBytes === undefined ? {} : { maxSnapshotBytes: opts.maxSnapshotBytes }),
  });
};

interface IStream {
  next: (opts: { ms: number }) => Promise<{ flows: { id: string }[] } | undefined>;
  status: number;
  close: () => void;
}

/** Reads the `data:` messages of the stream, one JSON snapshot per call. */
const openStream = async (opts: {
  url: string;
  headers?: Record<string, string>;
}): Promise<IStream> => {
  const controller = new AbortController();
  const response = await fetch(opts.url, { signal: controller.signal, headers: opts.headers });
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const next: IStream['next'] = async ({ ms }) => {
    const deadline = Date.now() + ms;

    while (reader !== undefined && Date.now() < deadline) {
      const end = buffer.indexOf('\n\n');

      if (end >= 0) {
        const block = buffer.slice(0, end);

        buffer = buffer.slice(end + 2);

        const data = block.split('\n').find((row) => {
          return row.startsWith('data: ');
        });

        if (data !== undefined) {
          return JSON.parse(data.slice('data: '.length));
        }

        continue;
      }

      const chunk = await Promise.race([
        reader.read(),
        Bun.sleep(Math.max(1, deadline - Date.now())).then(() => {
          return undefined;
        }),
      ]);

      if (chunk === undefined || chunk.done) {
        break;
      }

      buffer += decoder.decode(chunk.value);
    }

    return undefined;
  };

  return {
    next,
    status: response.status,
    close: () => {
      return controller.abort();
    },
  };
};

describe('BoardServer.openFile: the page the program that opens the browser is given', () => {
  const tokenOf = (server: { url: string }): string => {
    return new URL(server.url).searchParams.get(BoardServe.TOKEN_PARAM) ?? '';
  };

  const start = async (opts: { openFileTtlMs?: number; openFolder?: string } = {}) => {
    const { root, dir } = projectWithLog();
    const openFolder = opts.openFolder ?? join(root, '.agents/tmp');
    const server = await BoardServer.start({
      port: 0,
      dir,
      root: realpathSync(root),
      collect: () => {
        return BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } });
      },
      openFolder,
      ...(opts.openFileTtlMs === undefined ? {} : { openFileTtlMs: opts.openFileTtlMs }),
    });

    return { server, openFolder };
  };

  const gone = async (path: string): Promise<boolean> => {
    for (let waited = 0; waited < 3000; waited += 20) {
      if (!existsSync(path)) {
        return true;
      }

      await Bun.sleep(20);
    }

    return false;
  };

  test('there is none before the server runs or after it stops', async () => {
    expect(BoardServer.openFile()).toBeUndefined();

    await start();
    expect(BoardServer.openFile()).toBeDefined();

    await BoardServer.stop();
    expect(BoardServer.openFile()).toBeUndefined();
  });

  test('it is a file only its owner can read, in a private folder made inside the folder given, with no token in its path', async () => {
    const { server, openFolder } = await start();
    const path = BoardServer.openFile() ?? '';

    expect(dirname(dirname(path))).toBe(openFolder);
    expect(basename(dirname(path))).toMatch(/^board-open-/);
    expect(basename(path)).toBe('index.html');
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(path).not.toContain(tokenOf(server));
  });

  test('it sends the browser to the printed address and links to it', async () => {
    const { server } = await start();
    const body = readFileSync(BoardServer.openFile() ?? '', 'utf8');

    expect(body).toContain(`<meta http-equiv="refresh" content="0;url=${server.url}">`);
    expect(body).toContain(`<a href="${server.url}">`);
  });

  test('it is removed by the first request that carries the token, and not by one that does not', async () => {
    const { server } = await start();
    const path = BoardServer.openFile() ?? '';
    const refused = await fetch(server.url.split('?')[0]);

    expect(refused.status).toBe(403);
    expect(existsSync(path)).toBe(true);

    const page = await fetch(server.url);

    expect(page.status).toBe(200);
    const result = await gone(dirname(path));
    expect(result).toBe(true);
  });

  test('it is removed after the time allowed', async () => {
    await start({ openFileTtlMs: 50 });

    const path = BoardServer.openFile() ?? '';

    expect(existsSync(path)).toBe(true);
    const result = await gone(dirname(path));
    expect(result).toBe(true);
  });

  test('it is removed when the server stops', async () => {
    await start();

    const path = BoardServer.openFile() ?? '';

    expect(existsSync(path)).toBe(true);

    await BoardServer.stop();

    expect(existsSync(path)).toBe(false);
    expect(existsSync(dirname(path))).toBe(false);
  });

  test('a new file replaces the one before it', async () => {
    await start();

    const older = BoardServer.openFile() ?? '';
    const newer = BoardServer.openFile() ?? '';

    expect(older).not.toBe(newer);
    expect(existsSync(older)).toBe(false);
    expect(existsSync(dirname(older))).toBe(false);
    expect(existsSync(newer)).toBe(true);
  });

  test('a folder that cannot be made gives no file and no throw', async () => {
    const { root } = projectWithLog();

    await start({ openFolder: join(root, '.agents/local/vulcan.manifest.json/inner') });

    expect(BoardServer.openFile()).toBeUndefined();

    stderr.claim({
      parts: [
        '[board] cannot write the page that opens the browser: ENOTDIR',
        '/.agents/local/vulcan.manifest.json/inner',
      ],
    });
  });
});

describe('vulcan board serve', () => {
  test('the address is the configured name; the plain 127.0.0.1 address is the fallback; both reach the page, no other name does', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const port = new URL(server.url).port;

    expect(server.url.startsWith(`http://${HOSTNAME}:${port}/?t=`)).toBe(true);
    expect(server.fallback.startsWith(`http://127.0.0.1:${port}/?t=`)).toBe(true);
    expect(new URL(server.fallback).searchParams.get('t')).toBe(
      new URL(server.url).searchParams.get('t'),
    );
    const result = await fetch(server.fallback);
    expect(result.status).toBe(200);
    const result2 = await fetch(server.fallback, { headers: { host: `${HOSTNAME}:${port}` } });
    expect(result2.status).toBe(200);
    const result3 = await fetch(server.fallback, { headers: { host: `evil.localhost:${port}` } });
    expect(result3.status).toBe(403);
  });

  test('a project name is used in the address, and the default is then refused', async () => {
    const { root, dir } = projectWithLog();
    const server = await BoardServer.start({
      port: 0,
      dir,
      root: realpathSync(root),
      hostname: 'my-board.localhost',
      collect: () => {
        return BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } });
      },
    });
    const port = new URL(server.url).port;

    expect(server.url.startsWith(`http://my-board.localhost:${port}/?t=`)).toBe(true);
    const result = await fetch(server.fallback, {
      headers: { host: `my-board.localhost:${port}` },
    });
    expect(result.status).toBe(200);
    const result2 = await fetch(server.fallback, { headers: { host: `${HOSTNAME}:${port}` } });
    expect(result2.status).toBe(403);
  });

  test('serves the page on 127.0.0.1 with the token, and the headers a local page needs', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const response = await fetch(server.url);
    const html = await response.text();

    expect(server.url.startsWith(`http://${HOSTNAME}:`)).toBe(true);
    expect(response.status).toBe(200);
    expect(html).toContain('id="board-data"');
    expect(html).toContain(`"stream":"${BoardServe.STREAM_PATH}?${BoardServe.TOKEN_PARAM}=`);
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('content-security-policy')).toContain("connect-src 'self'");
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  test('a request with no token, a wrong token or a foreign Origin is refused with no body', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const base = server.url.split('?')[0];
    const none = await fetch(base);
    const wrong = await fetch(`${base}?t=${'0'.repeat(32)}`);
    const foreign = await fetch(server.url, { headers: { origin: 'http://evil.example' } });
    const posted = await fetch(server.url, { method: 'POST' });

    expect([none.status, wrong.status, foreign.status, posted.status]).toEqual([
      403, 403, 403, 405,
    ]);
    const result = await none.text();
    expect(result).toBe('');
    const result2 = await foreign.text();
    expect(result2).toBe('');
  });

  test('the stream sends the board at once, then a new snapshot when the log changes', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });
    const first = await stream.next({ ms: 3000 });

    expect(stream.status).toBe(200);
    expect(
      first?.flows.map((flow) => {
        return flow.id;
      }),
    ).not.toContain('F-9');

    writeEvent({
      root,
      event: line({
        minute: 200,
        kind: 'commit',
        actor: 'pnt-vulcan-1',
        flow: 'F-9',
        summary: 'a new flow',
        ref: 'ffff000',
      }),
    });

    const second = await stream.next({ ms: 5000 });

    expect(
      second?.flows.map((flow) => {
        return flow.id;
      }),
    ).toContain('F-9');
    stream.close();
  });

  test('a log that does not exist yet is an empty board, and the first line of it arrives', async () => {
    const root = createProject({ files: { '.agents/local/vulcan.manifest.json': '{}' } });
    const dir = join(root, '.agents/local');
    const server = await startOn({ root, dir, port: 0 });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });
    const first = await stream.next({ ms: 3000 });

    expect(first?.flows).toEqual([]);

    writeEvent({
      root,
      event: line({
        minute: 1,
        kind: 'commit',
        actor: 'a',
        flow: 'F-1',
        summary: 's',
        ref: 'abc1234',
      }),
    });

    const second = await stream.next({ ms: 5000 });

    expect(
      second?.flows.map((flow) => {
        return flow.id;
      }),
    ).toEqual(['F-1']);
    stream.close();
  });

  test('a stream without the token is refused, and at most eight are open at once', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const url = server.url.replace('/?', '/stream?');
    const refused = await fetch(url.split('?')[0]);
    const open: IStream[] = [];

    for (let index = 0; index < BoardServe.MAX_STREAMS; index++) {
      const result = await openStream({ url });
      open.push(result);
    }

    const ninth = await fetch(url);

    expect(refused.status).toBe(403);
    expect(
      open.map((stream) => {
        return stream.status;
      }),
    ).toEqual(Array(BoardServe.MAX_STREAMS).fill(200));
    expect(ninth.status).toBe(503);

    for (const stream of open) {
      stream.close();
    }
  });

  test('a snapshot over the cap is not sent, and the stream says so', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0, maxSnapshotBytes: 10 });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });
    const first = await stream.next({ ms: 3000 });

    expect(first).toMatchObject({ tooLarge: true });
    stream.close();
  });

  test('a multibyte token is a 403 with no body, never a server error with a stack', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const base = server.url.split('?')[0];
    const page = await fetch(`${base}?t=${encodeURIComponent('é'.repeat(32))}`);
    const stream = await fetch(`${base}stream?t=${encodeURIComponent('é'.repeat(32))}`);

    expect([page.status, stream.status]).toEqual([403, 403]);
    const result = await page.text();
    expect(result).toBe('');
    const result2 = await stream.text();
    expect(result2).toBe('');
  });

  test('an uppercase Host is answered like a lowercase one', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const port = new URL(server.url).port;
    const response = await fetch(server.url, { headers: { host: `LocalHost:${port}` } });

    expect(response.status).toBe(200);
  });

  test('a log that cannot be read: the page is 503 with no body, the stream keeps the last snapshot, and one line says why', async () => {
    const { root, dir } = projectWithLog();
    let broken = false;
    const server = await BoardServer.start({
      port: 0,
      dir,
      root: realpathSync(root),
      collect: () => {
        if (broken) {
          throw new Error('EACCES: permission denied');
        }

        return BoardCommand.collect({
          root,
          since: SINCE,
          args: { repos: [], noGithub: true },
        });
      },
    });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });
    const first = await stream.next({ ms: 3000 });

    broken = true;

    const page = await fetch(server.url);

    writeEvent({
      root,
      event: line({
        minute: 400,
        kind: 'commit',
        actor: 'a',
        flow: 'F-8',
        summary: 's',
        ref: 'abc1234',
      }),
    });

    const second = await stream.next({ ms: 1500 });

    expect(page.status).toBe(503);
    const result = await page.text();
    expect(result).toBe('');
    expect(second, 'a failed read must not send a snapshot').toBeUndefined();
    expect(first?.flows.length).toBeGreaterThan(0);
    stderr.claimSome({ parts: ['[board] cannot read the board: EACCES'] });

    broken = false;

    const again = await fetch(server.url);

    expect(again.status).toBe(200);
    stream.close();
  });

  test('a stream that does not read skips snapshots instead of queueing them', async () => {
    const { root, dir } = projectWithLog();
    let reads = 0;
    const server = await BoardServer.start({
      port: 0,
      dir,
      root: realpathSync(root),
      // Large enough that a stream nobody reads is still writing the one before when the next is ready.
      collect: () => {
        reads += 1;

        return {
          ...BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } }),
          title: `${reads} ${'x'.repeat(4_000_000)}`,
        };
      },
    });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });

    for (let minute = 500; minute < 508; minute += 1) {
      writeEvent({
        root,
        event: line({
          minute,
          kind: 'commit',
          actor: 'a',
          flow: 'F-9',
          summary: 's',
          ref: 'abc1234',
        }),
      });
      await Bun.sleep(BoardServe.DEBOUNCE_MS + 150);
    }

    let frames = 0;

    for (let more = true; more;) {
      const frame = await stream.next({ ms: 2000 });

      more = frame !== undefined;
      frames += more ? 1 : 0;
    }

    stream.close();
    expect(reads, 'each change must be read once').toBeGreaterThan(5);
    expect(frames, 'every snapshot was queued for a stream that did not read').toBeLessThan(reads);
  }, 30_000);

  test('a snapshot is capped by bytes, not by characters', async () => {
    const { root, dir } = projectWithLog();

    writeEvent({
      root,
      event: line({
        minute: 150,
        kind: 'commit',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'é'.repeat(40),
        ref: 'abc1234',
      }),
    });

    const server = await startOn({ root, dir, port: 0 });
    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });
    const small = await stream.next({ ms: 3000 });

    stream.close();
    await BoardServer.stop();

    const json = JSON.stringify(small);
    const bytes = Buffer.byteLength(json);
    const cap = json.length + 1;

    expect(bytes, 'the fixture must hold multibyte text').toBeGreaterThan(cap);

    const capped = await startOn({ root, dir, port: 0, maxSnapshotBytes: cap });
    const again = await openStream({ url: capped.url.replace('/?', '/stream?') });

    const result = await again.next({ ms: 3000 });
    expect(result).toMatchObject({ tooLarge: true });
    again.close();
  });

  test('a busy port falls back to a free one and says so', async () => {
    const { root, dir } = projectWithLog();
    const busy = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => {
        return new Response('x');
      },
    });
    const busyPort = busy.port;

    if (busyPort === undefined) {
      throw new Error('the busy server has no port');
    }

    const server = await startOn({ root, dir, port: busyPort });

    expect(new URL(server.url).port).not.toBe(String(busyPort));
    expect(server.note).toContain(`port ${busyPort} is busy`);
    const result = await fetch(server.url);
    expect(result.status).toBe(200);

    await busy.stop(true);
  });

  test('an explicit port is strict: a busy port is an error, nothing starts on another one (a board started twice at once)', async () => {
    const { root, dir } = projectWithLog();
    const busy = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => {
        return new Response('x');
      },
    });
    const port = busy.port ?? 0;
    let failure: unknown;

    try {
      const started = await BoardServer.start({
        dir,
        root: realpathSync(root),
        collect: () => {
          return BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } });
        },
        port,
        strictPort: true,
      });

      failure = started;
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain('in use');
    await busy.stop(true);
  });

  test('every refusal carries the identity header, so a probe knows a VULCAN board without the token', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const bare = await fetch(`http://127.0.0.1:${new URL(server.url).port}/`);

    expect(bare.status).toBe(403);
    expect(bare.headers.get('x-vulcan-board')).toBe(VULCAN_VERSION);
    expect(bare.headers.get('x-vulcan-board-root')).toBe(encodeURI(realpathSync(root)));
  });

  test("the server has no answer of its own: a favicon or any other path is the board's refusal, with the identity headers", async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const origin = `http://127.0.0.1:${new URL(server.url).port}`;
    const token = new URL(server.url).searchParams.get(BoardServe.TOKEN_PARAM);

    for (const path of ['/favicon.ico', '/doc', '/openapi.json', '/stream/x']) {
      const refused = await fetch(`${origin}${path}`);

      expect(refused.status, path).toBe(403);
      expect(refused.headers.get('x-vulcan-board'), path).toBe(VULCAN_VERSION);
      const result4 = await refused.text();
      expect(result4, path).toBe('');
    }

    const unknown = await fetch(`${origin}/favicon.ico?${BoardServe.TOKEN_PARAM}=${token}`);

    expect(unknown.status).toBe(404);
    expect(unknown.headers.get('x-vulcan-board')).toBe(VULCAN_VERSION);
    const result5 = await unknown.text();
    expect(result5).toBe('');
  });

  test('a stop with a stream open frees the port in less than the time a replacing board waits', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const port = Number(new URL(server.url).port);
    const stream = await openStream({
      url: server.url.replace('/?', `${BoardServe.STREAM_PATH}?`),
    });

    const result6 = await stream.next({ ms: 2000 });
    expect(result6).toBeDefined();

    const began = Date.now();

    await BoardServer.stop();
    stream.close();

    expect(Date.now() - began).toBeLessThan(BoardServe.STOP_MS);
    Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } }).stop(true);
  });

  test('a project path outside Latin-1 is named on a refusal, not turned into a server error', async () => {
    const project = projectWithLog();
    const root = '/home/someone/Dự án/é';
    const server = await BoardServer.start({
      root,
      dir: project.dir,
      collect: () => {
        return BoardCommand.collect({
          root: project.root,
          since: SINCE,
          args: { repos: [], noGithub: true },
        });
      },
      port: 0,
    });
    const bare = await fetch(`http://127.0.0.1:${new URL(server.url).port}/`);

    expect(bare.status).toBe(403);
    expect(bare.headers.get('x-vulcan-board')).toBe(VULCAN_VERSION);
    expect(bare.headers.get('x-vulcan-board-root')).toBe(encodeURI(root));
  });

  test('the stop endpoint: 200 with the header frees the port; 403 without it, and no CORS header anywhere', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });
    const port = new URL(server.url).port;
    const stopUrl = `http://127.0.0.1:${port}${BoardServe.STOP_PATH}`;

    const bare = await fetch(stopUrl, { method: 'POST' });
    expect(bare.status).toBe(403);
    expect(bare.headers.get('access-control-allow-origin')).toBeNull();

    const get = await fetch(stopUrl, { headers: { 'x-vulcan-board-stop': '1' } });
    expect(get.status).toBe(403);

    const options = await fetch(stopUrl, { method: 'OPTIONS' });
    expect(options.status).toBe(403);

    const good = await fetch(stopUrl, {
      method: 'POST',
      headers: { 'x-vulcan-board-stop': '1' },
    });

    expect(good.status).toBe(200);

    // Free means another listener can bind the port, not only that a request fails.
    let freed = false;

    for (let at = 0; at < 40 && !freed; at += 1) {
      try {
        Bun.listen({ hostname: '127.0.0.1', port: Number(port), socket: { data() {} } }).stop(true);
        freed = true;
      } catch {
        await Bun.sleep(50);
      }
    }

    expect(freed).toBe(true);
  });

  test('a stop request ends the real vulcan-board serve process, not only its server', async () => {
    const { root } = projectWithLog();
    const child = Bun.spawn({
      cmd: [process.execPath, BOARD_DIST, 'serve', '--port', '0', '--no-github'],
      cwd: root,
      stdout: 'pipe',
      stderr: 'pipe',
    });

    try {
      const reader = child.stdout.getReader();
      const first = await Promise.race([
        reader.read(),
        Bun.sleep(10_000).then(() => {
          return undefined;
        }),
      ]);
      const url = new TextDecoder().decode(first?.value).trim();

      reader.releaseLock();
      expect(url).toContain('?t=');

      const stop = await fetch(`http://127.0.0.1:${new URL(url).port}${BoardServe.STOP_PATH}`, {
        method: 'POST',
        headers: { 'x-vulcan-board-stop': '1' },
      });

      expect(stop.status).toBe(200);

      const code = await Promise.race([
        child.exited,
        Bun.sleep(5000).then(() => {
          return 'alive';
        }),
      ]);

      expect(code).toBe(0);
    } finally {
      child.kill();
    }
  }, 20_000);

  test('stop closes the port', async () => {
    const { root, dir } = projectWithLog();
    const server = await startOn({ root, dir, port: 0 });

    await BoardServer.stop();

    let failure: unknown;

    try {
      await fetch(server.url);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeDefined();
  });

  test('without --open the token is never written to the project: no file holds it, and the event log is untouched', async () => {
    const { root, dir } = projectWithLog();
    const file = EventStore.fileOf({ root });
    const before = readFileSync(file);
    const eventsBefore = EventStore.readAll({ root }).events;
    const server = await startOn({ root, dir, port: 0 });
    const token = new URL(server.url).searchParams.get(BoardServe.TOKEN_PARAM) ?? '';

    const result = await fetch(server.url);
    await result.text();

    const stream = await openStream({ url: server.url.replace('/?', '/stream?') });

    await stream.next({ ms: 3000 });
    stream.close();

    const holders: string[] = [];

    const scan = (folder: string): void => {
      const folderEntries = readdirSync(folder, { withFileTypes: true });

      for (const entry of folderEntries) {
        const path = join(folder, entry.name);

        if (entry.isDirectory()) {
          scan(path);
        } else if (readFileSync(path, 'utf8').includes(token)) {
          holders.push(path);
        }
      }
    };

    scan(root);

    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(holders).toEqual([]);
    expect(readFileSync(file).equals(before)).toBe(true);
    expect(EventStore.readAll({ root }).events).toEqual(eventsBefore);
  });

  test('two runs have two tokens', async () => {
    const { root, dir } = projectWithLog();
    const first = await startOn({ root, dir, port: 0 });
    const tokenOne = new URL(first.url).searchParams.get(BoardServe.TOKEN_PARAM);

    await BoardServer.stop();

    const second = await startOn({ root, dir, port: 0 });

    expect(new URL(second.url).searchParams.get(BoardServe.TOKEN_PARAM)).not.toBe(tokenOne);
  });
});
