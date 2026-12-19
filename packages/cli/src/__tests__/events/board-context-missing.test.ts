import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { cpSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, VulzLogger } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(60_000);

const PACKAGE = join(import.meta.dir, '../../..');

/** A copy of the hook and the sources it loads, in a project of its own that logs events and has one flow. */
const copied = (): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });

  for (const folder of ['src', 'base/hooks']) {
    cpSync(join(PACKAGE, folder), join(root, 'copy', folder), { recursive: true });
  }

  // The copy sits outside node_modules, so the packages its sources import are found through this link.
  symlinkSync(join(PACKAGE, 'node_modules'), join(root, 'copy', 'node_modules'));

  VulzLogger.commit({
    source: 'cli',
    root,
    events: [
      EventLog.build({
        type: 'flow',
        summary: 'Sign in',
        actor: 'a',
        source: 'cli',
        flowId: 'VULZ-ACME-1',
        session: 's1',
        steps: [{ text: 'Token', done: false }],
      }),
    ],
  });

  return root;
};

const prompt = (root: string) => {
  const result = Bun.spawnSync({
    cmd: [process.execPath, join(root, 'copy/base/hooks/board-context.ts')],
    cwd: root,
    env: { ...hermeticEnv(), CLAUDE_PROJECT_DIR: root, VULCAN_ACTOR: 'a' },
    stdin: new TextEncoder().encode(
      JSON.stringify(wire({ hookEventName: 'UserPromptSubmit', sessionId: 's1', cwd: root })),
    ),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 30_000,
  });

  return {
    code: result.exitCode,
    out: result.stdout.toString(),
    error: result.stderr.toString(),
  };
};

describe('the reminder hook and the module of the step numbers', () => {
  test('with the module there, the line names the step by its number', () => {
    const result = prompt(copied());

    expect(result.code).toBe(0);
    expect(result.out).toContain('step 1 (1/1): Token');
  });

  test.each([
    ['missing', undefined],
    ['broken', 'export const = ;'],
  ])('%s: the prompt goes on, with nothing added and a note', async (_name, text) => {
    const root = copied();
    const module = join(root, 'copy/src/events/flow-items.ts');

    rmSync(module);

    if (text !== undefined) {
      await Bun.write(module, text);
    }

    const result = prompt(root);

    expect(result.code).toBe(0);
    expect(result.out).toBe('');
    expect(result.error).toContain('the turn starts without it');
  });
});
