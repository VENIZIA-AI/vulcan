import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { sampleLines, writeEvents } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';

afterAll(removeProjects);

const CLI = join(import.meta.dir, '..', '..', '..', 'cli', 'src', 'entry', 'cli.ts');

/**
 * A project with what IGNIS reads at boot: a `.env` its check refuses (an empty `APP_ENV_` value), and a `bunfig.toml`
 * preload that leaves a mark when it runs.
 */
const projectWithEnv = (): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': '{}',
      '.git/HEAD': 'ref: refs/heads/x\n',
      '.env': 'ALLOW_EMPTY_ENV_VALUE=false\nAPP_ENV_EMPTY_THING=\n',
      'bunfig.toml': 'preload = ["./preload.ts"]\n',
      'preload.ts':
        "require('node:fs').writeFileSync('preload-ran.txt', process.argv.join(' '));\n",
    },
  });

  writeEvents({ root, events: sampleLines() });

  return root;
};

/** `vulcan board serve` with `bunFlags`, in `root`: the address it prints, then a SIGTERM; the exit code and stderr. */
const serve = async (opts: { root: string; bunFlags: string[] }) => {
  const child = Bun.spawn({
    cmd: [process.execPath, ...opts.bunFlags, CLI, 'board', 'serve', '--port', '0', '--no-github'],
    cwd: opts.root,
    stdout: 'pipe',
    stderr: 'pipe',
  });

  try {
    const reader = child.stdout.getReader();
    const first = await reader.read();
    const url = new TextDecoder().decode(first.value).trim();

    reader.releaseLock();
    child.kill('SIGTERM');

    const code = await child.exited;
    const errors = new Response(child.stderr);
    const stderr = await errors.text();

    return { url, code, stderr };
  } finally {
    child.kill();
  }
};

describe("the project's own environment is not the board's", () => {
  test('an empty APP_ENV_ value IGNIS would refuse does not stop the board', async () => {
    const root = projectWithEnv();
    const result = await serve({ root, bunFlags: [] });

    expect(result.stderr).not.toContain('validateEnvs');
    expect(result.url).toContain('?t=');
    expect(result.code).toBe(0);
  }, 20_000);

  test('under the auto-start flags the board reads no .env and runs no bunfig preload', async () => {
    const root = projectWithEnv();
    const result = await serve({ root, bunFlags: ['--no-env-file', '--config=/dev/null'] });

    expect(result.url).toContain('?t=');
    expect(result.code).toBe(0);
    expect(existsSync(join(root, 'preload-ran.txt'))).toBe(false);
  }, 20_000);
});
