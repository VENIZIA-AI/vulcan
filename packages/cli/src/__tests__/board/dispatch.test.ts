import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoardDispatch } from '../../board/dispatch.ts';
import { VULCAN_VERSION } from '../../common/paths.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CLI = join(import.meta.dir, '..', '..', 'entry', 'cli.ts');

const BOARD = 'node_modules/@venizia/vulcan-board';

/** A project whose own `@venizia/vulcan-board` is `manifest`, with `bin` as its entry when given. */
const projectWith = (opts: { manifest: string; bin?: string }): string => {
  return createProject({
    files: {
      [`${BOARD}/package.json`]: opts.manifest,
      ...(opts.bin === undefined ? {} : { [`${BOARD}/dist/cli.js`]: opts.bin }),
    },
  });
};

const manifestOf = (opts: { version?: string }): string => {
  return JSON.stringify({
    name: '@venizia/vulcan-board',
    version: opts.version ?? VULCAN_VERSION,
    bin: { 'vulcan-board': './dist/cli.js' },
  });
};

// A stand-in board: it records the flags bun got and its arguments, then exits 3.
const RECORDING_BIN =
  "await Bun.write('board-ran.json', JSON.stringify({ execArgv: process.execArgv, args: process.argv.slice(2) }));\nprocess.exit(3);\n";

// A stand-in board that runs until a SIGTERM reaches it, and records that it did.
const WAITING_BIN = `process.on('SIGTERM', () => {
  require('node:fs').writeFileSync('board-signal.txt', 'SIGTERM');
  process.exit(0);
});
require('node:fs').writeFileSync('board-ready.txt', '1');
setInterval(() => undefined, 1000);
`;

describe('the dispatch runs the board of the project', () => {
  test('no board anywhere: why, and the install line', () => {
    expect(BoardDispatch.binOf({ from: [] })).toBe(
      `@venizia/vulcan-board is not installed: run bun add -d --exact @venizia/vulcan-board@${VULCAN_VERSION}`,
    );
  });

  test('a package.json that is not JSON is the install line, not a crash', () => {
    const root = projectWith({ manifest: '{"name": "@venizia/vu' });

    expect(BoardDispatch.binOf({ from: [root] })).toBe(
      `@venizia/vulcan-board has a package.json that is not JSON: run bun add -d --exact @venizia/vulcan-board@${VULCAN_VERSION}`,
    );

    const result = runCli({ args: ['board', 'show'], cwd: root });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('has a package.json that is not JSON');
  });

  test('another version, and a missing entry, are each one line', () => {
    expect(
      BoardDispatch.binOf({ from: [projectWith({ manifest: manifestOf({ version: '0.0.1' }) })] }),
    ).toBe(
      `@venizia/vulcan-board is 0.0.1, this vulcan is ${VULCAN_VERSION}: run bun add -d --exact @venizia/vulcan-board@${VULCAN_VERSION}`,
    );
    expect(BoardDispatch.binOf({ from: [projectWith({ manifest: manifestOf({}) })] })).toBe(
      '@venizia/vulcan-board has no ./dist/cli.js: reinstall it, or run make build in its repository',
    );
  });

  test("the board's exit code is the command's, and bun's own flags pass on to it", () => {
    const root = projectWith({ manifest: manifestOf({}), bin: RECORDING_BIN });
    const result = runCli({
      args: ['board', 'show', '--no-github'],
      cwd: root,
      bunFlags: ['--no-env-file', '--config=/dev/null'],
    });
    const ran = JSON.parse(readFileSync(join(root, 'board-ran.json'), 'utf8'));

    expect(result.code).toBe(3);
    expect(ran.execArgv).toEqual(['--no-env-file', '--config=/dev/null']);
    expect(ran.args.at(-1)).toBe('--no-github');
  });

  test('a SIGTERM to vulcan reaches the board, and its exit code comes back', async () => {
    const root = projectWith({ manifest: manifestOf({}), bin: WAITING_BIN });
    const child = Bun.spawn({
      cmd: [process.execPath, CLI, 'board', 'serve'],
      cwd: root,
      stdout: 'ignore',
      stderr: 'pipe',
    });

    try {
      for (let at = 0; at < 100 && !existsSync(join(root, 'board-ready.txt')); at += 1) {
        await Bun.sleep(50);
      }

      child.kill('SIGTERM');

      const code = await child.exited;

      expect(code).toBe(0);
      expect(readFileSync(join(root, 'board-signal.txt'), 'utf8')).toBe('SIGTERM');
    } finally {
      child.kill();
    }
  }, 20_000);
});
