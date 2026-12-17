import { afterAll, describe, expect, test, afterEach, beforeEach } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { LocalChoice } from '../../agents/local.ts';
import { BoardAutoStart } from '../../board/auto-start.ts';
import { VULCAN_VERSION } from '../../common/paths.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { CLI, killGroupAfterTest } from '../helpers/run.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterAll(removeProjects);

// A stand-in for the project's own `vulcan`: it records its arguments, the folder it ran in and the variables it got.
const FAKE =
  "await Bun.write('started.txt', JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env) }));\n";

const project = (opts: { autoStart?: boolean; log?: boolean }): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({ events: { log: opts.log ?? true } }),
      '.agents/local/profile.json': JSON.stringify({
        schemaVersion: 1,
        ...(opts.autoStart === undefined
          ? {}
          : { board: { serve: { autoStart: opts.autoStart } } }),
      }),
      'node_modules/.bin/vulcan': FAKE,
    },
  });
};

const waitFor = async (file: string): Promise<boolean> => {
  for (let at = 0; at < 100; at += 1) {
    if (existsSync(file)) {
      return true;
    }

    await Bun.sleep(50);
  }

  return false;
};

const freePort = (): number => {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const { port } = server;

  server.stop(true);

  return port;
};

const boardHeaders = (opts: { root?: string; version?: string }): Record<string, string> => {
  return {
    'x-vulcan-board': opts.version ?? VULCAN_VERSION,
    'x-vulcan-board-root': encodeURI(opts.root ?? realpathSync(process.cwd())),
  };
};

const answering = (opts: { headers?: Record<string, string> }) => {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => {
      return new Response('x', { status: 403, headers: opts.headers });
    },
  });
};

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('board.serve.autoStart is a personal setting', () => {
  test('the local file accepts it as a boolean and refuses anything else under board.serve', () => {
    const ok = createProject({
      files: {
        '.agents/local/profile.json': JSON.stringify({
          schemaVersion: 1,
          board: { serve: { autoStart: true } },
        }),
      },
    });
    const bad = createProject({
      files: {
        '.agents/local/profile.json': JSON.stringify({
          schemaVersion: 1,
          board: { serve: { autoStart: 'yes' } },
        }),
      },
    });

    expect(LocalChoice.read({ root: ok }).ok).toBe(true);
    expect(LocalChoice.read({ root: bad }).ok).toBe(false);
  });

  test('it is on only with the local setting and the event log', () => {
    expect(BoardAutoStart.isOn({ root: project({ autoStart: true }) })).toBe(true);
    expect(BoardAutoStart.isOn({ root: project({}) })).toBe(false);
    expect(BoardAutoStart.isOn({ root: project({ autoStart: false }) })).toBe(false);
    expect(BoardAutoStart.isOn({ root: project({ autoStart: true, log: false }) })).toBe(false);
    expect(BoardAutoStart.isOn({ root: createProject({ files: {} }) })).toBe(false);
  });
});

describe('the board started by a session', () => {
  test('nothing listens: the project own vulcan starts detached with --port, a trimmed environment and a private log', async () => {
    const root = project({ autoStart: true });
    const port = freePort();
    const before = { ...process.env };

    process.env.VULCAN_ACTOR = 'someone-1';
    process.env.SOME_API_KEY = 'secret';

    try {
      const result = await BoardAutoStart.tick({ root, port });
      expect(result).toBe('started');
    } finally {
      process.env = before;
    }

    const result2 = await waitFor(join(root, 'started.txt'));
    expect(result2).toBe(true);

    const seen = JSON.parse(readFileSync(join(root, 'started.txt'), 'utf8'));

    expect(seen.args).toEqual(['board', 'serve', '--port', String(port)]);
    expect(seen.cwd).toBe(root);
    expect(seen.env).not.toContain('VULCAN_ACTOR');
    expect(seen.env).not.toContain('SOME_API_KEY');
    expect(seen.env).toContain('PATH');
    expect(statSync(join(root, '.agents/tmp/board-serve.log')).mode % 0o1000).toBe(0o600);
  });

  test('a board the project cannot run: one line says why, nothing is started', async () => {
    const root = project({ autoStart: true });
    const port = freePort();

    // The project's own board, at another version: the lookup stops there.
    mkdirSync(join(root, 'node_modules/@venizia/vulcan-board'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules/@venizia/vulcan-board/package.json'),
      JSON.stringify({ name: '@venizia/vulcan-board', version: '0.0.1' }),
    );

    const result = await BoardAutoStart.tick({ root, port });

    expect(result).toBe('failed');
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    expect(readFileSync(join(root, '.agents/tmp/board-serve.log'), 'utf8')).toContain(
      'vulcan: [session-start] no board was started: @venizia/vulcan-board is 0.0.1',
    );
    stderr.claim({
      parts: ['vulcan: [session-start] no board was started: @venizia/vulcan-board is 0.0.1'],
    });
  });

  test('a VULCAN board of this project at this version answers: nothing is started, twice never', async () => {
    const root = project({ autoStart: true });
    const server = answering({ headers: boardHeaders({ root }) });

    const result = await BoardAutoStart.tick({ root, port: server.port });
    expect(result).toBe('running');
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
  });

  test('a board of this project at another version is stopped and a new one is started', async () => {
    const root = project({ autoStart: true });
    let stopCalls = 0;
    let stopped = false;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        const url = new URL(request.url);

        if (url.pathname === '/__vulcan/stop') {
          stopCalls += 1;

          if (request.headers.get('x-vulcan-board-stop') === '1') {
            // A stopped board stops answering: the next probe of the tick is refused, which reads free.
            stopped = true;
            setTimeout(() => {
              return server.stop(true);
            }, 50);

            return new Response(null, { status: 200 });
          }

          return new Response(null, { status: 403 });
        }

        return stopped
          ? new Response(null, { status: 503 })
          : new Response('x', {
              status: 403,
              headers: boardHeaders({ root, version: '0.0.1' }),
            });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });
    expect(stopCalls).toBe(1);
    expect(result).toBe('started');
    await server.stop(true);
  });

  test('a board of another project answers: nothing is started and nothing is stopped', async () => {
    const root = project({ autoStart: true });
    let stopCalls = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopCalls += 1;

          return new Response(null, { status: 403 });
        }

        return new Response('x', {
          status: 403,
          headers: boardHeaders({ root: '/somewhere/else' }),
        });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(stopCalls).toBe(0);
    expect(result).toBe('occupied');
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} holds a VULCAN board of version ${VULCAN_VERSION} of another project (/somewhere/else), so no board was started`,
      ],
    });
    await server.stop(true);
  });

  test('a board from before the root header is never asked to stop: stale, one line, nothing started', async () => {
    const root = project({ autoStart: true });
    let stopCalls = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopCalls += 1;
        }

        return new Response('x', { status: 403, headers: { 'x-vulcan-board': '1' } });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(result).toBe('stale');
    expect(stopCalls).toBe(0);
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    stderr.claim({
      parts: [
        `vulcan: [session-start] a VULCAN board from before 0.5.0-18 holds port ${port}; stop it with Ctrl+C where it runs, or end its vulcan board serve process; this session runs ${VULCAN_VERSION}`,
      ],
    });
  });

  test('a board of another project that takes the port after the stop ends the wait at once: occupied, nothing started', async () => {
    const root = project({ autoStart: true });
    let stopped = false;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopped = request.headers.get('x-vulcan-board-stop') === '1';

          return new Response(null, { status: 200 });
        }

        return new Response('x', {
          status: 403,
          headers: stopped
            ? boardHeaders({ root: '/somewhere/else' })
            : boardHeaders({ root, version: '0.0.1' }),
        });
      },
    });
    const { port } = server;
    const began = Date.now();

    const result = await BoardAutoStart.tick({ root, port });

    expect(result).toBe('occupied');
    expect(Date.now() - began).toBeLessThan(1500);
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} holds a VULCAN board of version ${VULCAN_VERSION} of another project (/somewhere/else), so no board was started`,
      ],
    });
  });

  test('a port still held after a stop is reported, and nothing is started on it', async () => {
    const root = project({ autoStart: true });
    let stopped = false;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopped = true;

          return new Response(null, { status: 200 });
        }

        // The board answers the stop and keeps answering as the old board.
        return new Response('x', {
          status: 403,
          headers: boardHeaders({ root, version: '0.0.1' }),
        });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(result).toBe('stale');
    expect(stopped).toBe(true);
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} still holds a VULCAN board of version 0.0.1 after a stop: stop it by hand`,
      ],
    });
  });

  test('something that is not a VULCAN board on the port after the stop is foreign: nothing is started on it', async () => {
    const root = project({ autoStart: true });
    let stopped = false;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopped = true;

          return new Response(null, { status: 200 });
        }

        return stopped
          ? new Response(null, { status: 503 })
          : new Response('x', { status: 403, headers: boardHeaders({ root, version: '0.0.1' }) });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(result).toBe('foreign');
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} is held by something that is not a VULCAN board, so no board was started`,
      ],
    });
  });

  test('a project path outside Latin-1 is read: its own board at this version is running', async () => {
    const root = '/home/someone/Dự án/é';
    const server = answering({ headers: boardHeaders({ root }) });
    const port = server.port ?? 0;

    const result = await BoardAutoStart.probe({ port, root, version: VULCAN_VERSION });

    expect(result.state).toBe('board');
    await server.stop(true);
  });

  test('an old board without a stop endpoint is reported, not replaced', async () => {
    const root = project({ autoStart: true });
    let stopCalls = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopCalls += 1;

          return new Response(null, { status: 404 });
        }

        return new Response('x', {
          status: 403,
          headers: boardHeaders({ root, version: '0.0.1' }),
        });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(stopCalls).toBe(1);
    expect(result).toBe('stale');
    expect(readFileSync(join(root, '.agents/tmp/board-serve.log'), 'utf8')).toContain(
      'stop that board by hand',
    );
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} holds a VULCAN board of version 0.0.1; this session runs ${VULCAN_VERSION}: stop that board by hand (its process is the one running vulcan board serve), and the next session starts its own`,
      ],
    });
    await server.stop(true);
  });

  test('a start that loses a race to another session reads as running', async () => {
    const root = project({ autoStart: true });
    let stopped = false;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        const url = new URL(request.url);

        if (url.pathname === '/__vulcan/stop') {
          stopped = request.headers.get('x-vulcan-board-stop') === '1';

          return new Response(null, { status: 200 });
        }

        // After the stop, another session's new board answers: same root, new version.
        return new Response('x', {
          status: 403,
          headers: stopped ? boardHeaders({ root }) : boardHeaders({ root, version: '0.0.1' }),
        });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });
    expect(result).toBe('running');
    await server.stop(true);
  });

  test('a stop refused without its header is reported: the board stays, one line says so', async () => {
    const root = project({ autoStart: true });
    let stopCalls = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/__vulcan/stop') {
          stopCalls += 1;

          return new Response(null, { status: 403 });
        }

        return new Response('x', {
          status: 403,
          headers: boardHeaders({ root, version: '0.0.1' }),
        });
      },
    });
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });

    expect(stopCalls).toBe(1);
    expect(result).toBe('stale');
    expect(readFileSync(join(root, '.agents/tmp/board-serve.log'), 'utf8')).toContain(
      'stop that board by hand',
    );
    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} holds a VULCAN board of version 0.0.1; this session runs ${VULCAN_VERSION}: stop that board by hand (its process is the one running vulcan board serve), and the next session starts its own`,
      ],
    });
    await server.stop(true);
  });

  test('another program holds the port: nothing is started, and one line says so in the log', async () => {
    const root = project({ autoStart: true });
    const server = answering({});
    // Read before the stop: a stopped server has no port.
    const { port } = server;

    const result = await BoardAutoStart.tick({ root, port });
    expect(result).toBe('foreign');
    await server.stop(true);
    await Bun.sleep(100);
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
    expect(readFileSync(join(root, '.agents/tmp/board-serve.log'), 'utf8')).toContain(
      'is held by something that is not a VULCAN board',
    );

    stderr.claim({
      parts: [
        `vulcan: [session-start] port ${port} is held by something that is not a VULCAN board, so no board was started`,
      ],
    });
  });

  test('a listener that never answers is not a board: the probe gives up after its short timeout', async () => {
    const root = project({ autoStart: true });
    const silent = createServer(() => {
      return undefined;
    });

    await new Promise<void>((done) => {
      return silent.listen(0, '127.0.0.1', done);
    });

    const address = silent.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const began = Date.now();

    const result = await BoardAutoStart.probe({
      port,
      root: realpathSync(root),
      version: VULCAN_VERSION,
    });
    expect(result.state).toBe('other');
    expect(Date.now() - began).toBeLessThan(3000);
    silent.close();
    expect(existsSync(join(root, 'started.txt'))).toBe(false);
  });

  test('off: nothing is probed or started', async () => {
    const root = project({});

    const result = await BoardAutoStart.tick({ root, port: 1 });
    expect(result).toBe('off');
    expect(existsSync(join(root, '.agents/tmp'))).toBe(false);
  });

  test('the real command with a busy explicit port exits non-zero and says it cannot serve (the race loser leaves no orphan)', async () => {
    const root = project({ autoStart: true });
    const busy = answering({});
    const child = Bun.spawn({
      cmd: [process.execPath, CLI, 'board', 'serve', '--port', String(busy.port), '--no-github'],
      cwd: root,
      detached: true,
      stdout: 'ignore',
      stderr: 'pipe',
    });

    killGroupAfterTest({ pid: child.pid });

    const code = await child.exited;

    const output = new Response(child.stderr);
    const errors = await output.text();

    await busy.stop(true);
    expect(code).not.toBe(0);
    expect(errors).toContain('cannot serve');
  }, 20_000);
});
