#!/usr/bin/env bun
/**
 * Proves the packed board runs as a project installs it: pack okf, atlas, cli and board, install cli and board into an
 * empty project, import both board subpaths of the cli, then run `vulcan board show` and `vulcan board serve` through
 * the cli's dispatch. Catches a framework peer the workspace hoists but the board never declared, a `workspace:*` pin
 * left in a tarball, and a page or chunk missing from `files`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RepoTmp } from '@venizia/dev-configs/testing';
import { PackedTarball } from './packed-tarball.ts';
import { SmokeEnv } from './smoke-env.ts';

const PACKAGES_DIRECTORY = resolve(import.meta.dir, '..', '..', 'packages');

class SmokeFailure extends Error {}

const fail = (message: string): never => {
  throw new SmokeFailure(message);
};

const run = (opts: { command: string[]; cwd: string }) => {
  const result = spawnSync(opts.command[0], opts.command.slice(1), {
    cwd: opts.cwd,
    encoding: 'utf8',
    env: SmokeEnv.of({ env: process.env }),
  });

  return { status: result.status ?? -1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

const step = (opts: { name: string; command: string[]; cwd: string }): string => {
  const result = run(opts);

  return result.status === 0
    ? result.stdout
    : fail(`${opts.name}: exit ${result.status}\n${result.stderr}`);
};

const manifestOf = (opts: { directory: string }): Record<string, unknown> =>
  JSON.parse(readFileSync(join(PACKAGES_DIRECTORY, opts.directory, 'package.json'), 'utf8'));

const packedManifestOf = (opts: { tarball: string }): Record<string, Record<string, string>> =>
  JSON.parse(
    step({
      name: 'read the packed board',
      command: ['tar', '-xzOf', opts.tarball, 'package/package.json'],
      cwd: '.',
    }),
  );

const pack = (opts: { directory: string }): string => {
  const cwd = join(PACKAGES_DIRECTORY, opts.directory);
  const output = step({
    name: `pack ${opts.directory}`,
    command: ['bun', 'pm', 'pack', '--quiet'],
    cwd,
  });

  return PackedTarball.of({ directory: cwd, output }) ?? fail(`pack ${opts.directory}: no tarball`);
};

/** `vulcan board serve` on a free port: the page answers with the token, and SIGTERM to the cli ends both processes. */
const serve = async (opts: { sandbox: string }): Promise<void> => {
  const child = spawn('bun', ['x', 'vulcan', 'board', 'serve', '--port', '0', '--no-github'], {
    cwd: opts.sandbox,
    env: SmokeEnv.of({ env: process.env }),
  });
  const exited = new Promise<number | null>((done) => child.on('exit', done));
  let stdout = '';

  try {
    const url = await new Promise<string>((done, refuse) => {
      const timer = setTimeout(
        () => refuse(new SmokeFailure('board serve: no address in 20 s')),
        20_000,
      );

      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();

        if (stdout.includes('\n')) {
          clearTimeout(timer);
          done(stdout.trim());
        }
      });
    });
    const address = new URL(url);
    const page = await fetch(`http://127.0.0.1:${address.port}/?${address.searchParams}`);
    const html = await page.text();

    if (page.status !== 200 || !html.includes('id="board-data"')) {
      fail(`board serve: the page answered ${page.status}`);
    }

    child.kill('SIGTERM');

    const code = await exited;

    if (code !== 0) {
      fail(`board serve: exit ${code} after SIGTERM`);
    }

    if (stdout.trim() !== url) {
      fail(`board serve: stdout holds more than the address:\n${stdout}`);
    }
  } finally {
    child.kill('SIGKILL');
  }
};

const tarballs: string[] = [];
const sandbox = mkdtempSync(join(RepoTmp.apply(), 'vulcan-board-smoke-'));

try {
  for (const directory of ['okf', 'atlas', 'cli', 'board']) {
    tarballs.push(pack({ directory }));
  }

  const [okf, atlas, cli, board] = tarballs;
  const packed = packedManifestOf({ tarball: board });
  const cliVersion = String(manifestOf({ directory: 'cli' }).version);

  if (packed.peerDependencies?.['@venizia/vulcan'] !== cliVersion) {
    fail(
      `the packed board asks for @venizia/vulcan ${packed.peerDependencies?.['@venizia/vulcan']}, not ${cliVersion}`,
    );
  }

  writeFileSync(
    join(sandbox, 'package.json'),
    JSON.stringify({
      name: 'smoke',
      private: true,
      devDependencies: {
        '@venizia/vulcan': `file:${cli}`,
        '@venizia/vulcan-board': `file:${board}`,
      },
      overrides: { '@venizia/vulcan-okf': `file:${okf}`, '@venizia/vulcan-atlas': `file:${atlas}` },
    }),
  );
  // A project is a git repository: without one the board would take a folder above the sandbox as the project.
  step({ name: 'git init', command: ['git', 'init', '-q'], cwd: sandbox });
  step({ name: 'install', command: ['bun', 'install'], cwd: sandbox });
  step({
    name: 'import the board subpaths',
    command: [
      'bun',
      '-e',
      "const api = await import('@venizia/vulcan/board'); const shared = await import('@venizia/vulcan/board/shared'); if (typeof api.BoardStore?.lines !== 'function' || typeof shared.BoardStates !== 'function') process.exit(1);",
    ],
    cwd: sandbox,
  });
  step({
    name: 'board show',
    command: ['bun', 'x', 'vulcan', 'board', 'show', '--no-github'],
    cwd: sandbox,
  });

  if (!existsSync(join(sandbox, '.agents/local/reports/board.html'))) {
    fail('board show: no .agents/local/reports/board.html');
  }

  await serve({ sandbox });
} catch (error) {
  console.error(
    `pack-smoke-board: FAIL - ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  rmSync(sandbox, { recursive: true, force: true });

  for (const tarball of tarballs) {
    rmSync(tarball, { force: true });
  }
}

if (process.exitCode !== 1) {
  console.log(
    'pack-smoke-board: OK - install cli and board from their tarballs, import @venizia/vulcan/board and /board/shared, board show, board serve (page with the token, only the address on stdout, SIGTERM through the cli exits 0)',
  );
}
