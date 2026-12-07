import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import vulcanGuards from '../../../base/extensions/vulcan-guards.ts';
import fixture from '../fixtures/omp-tools-19.0.1.json';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const COVERED = ['bash', 'write', 'edit'];
const SAFE = ['read', 'glob', 'grep', 'find', 'web_search', 'wait', 'todo', 'goal'];

interface IBlock {
  block: boolean;
  reason: string;
}

type THandler = (
  event: { toolName: string; input: Record<string, unknown> },
  context: {
    cwd: string;
    hasUI: boolean;
    ui: { confirm: (title: string, message: string) => Promise<boolean> };
  },
) => Promise<IBlock | undefined>;

const handlerOf = (): THandler => {
  let captured: THandler | undefined;

  vulcanGuards({
    on: (_event, handler) => {
      captured = handler;
    },
  });

  if (captured === undefined) {
    throw new TypeError('the extension registered no tool_call handler');
  }

  return captured;
};

const projectWith = (opts: { manifest?: string } = {}): string => {
  const root = createProject({
    files: {
      'package.json': '{}',
      [GUARD_MANIFEST_FILE]: opts.manifest ?? guardManifest({ guard: {} }),
    },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

const call = (opts: { root: string; tool: string; hasUI?: boolean; answer?: boolean }) =>
  handlerOf()(
    { toolName: opts.tool, input: {} },
    {
      cwd: opts.root,
      hasUI: opts.hasUI ?? false,
      ui: { confirm: async () => opts.answer ?? false },
    },
  );

describe('a tool of omp that the guards do not know asks, as on Antigravity', () => {
  test('the list of omp 19.0.1: the covered three go to the guards, the safe ones pass, every other asks', async () => {
    const root = projectWith();
    const rest = fixture.tools.filter((name) => !COVERED.includes(name) && !SAFE.includes(name));

    expect(SAFE.every((name) => fixture.tools.includes(name))).toBe(true);
    expect(rest).toEqual(
      expect.arrayContaining([
        'task',
        'eval',
        'github',
        'ast_edit',
        'lsp',
        'debug',
        'update_notes',
      ]),
    );

    for (const tool of SAFE) {
      const result = await call({ root, tool });
      expect(result, tool).toBeUndefined();
    }

    for (const tool of rest) {
      // No UI: the ask is a block, and the reason names the tool.
      const blocked = await call({ root, tool });

      expect(blocked?.block, tool).toBe(true);
      expect(blocked?.reason, tool).toContain(`'${tool}'`);
    }
  });

  test('with a UI the owner decides: yes lets the call through, no blocks it', async () => {
    const root = projectWith();

    const result2 = await call({ root, tool: 'task', hasUI: true, answer: true });
    expect(result2).toBeUndefined();
    const declined = await call({ root, tool: 'task', hasUI: true, answer: false });

    expect(declined?.block).toBe(true);
  });

  test('a held ask (guard.asks: deny) denies it without asking', async () => {
    const root = projectWith({ manifest: guardManifest({ guard: { asks: 'deny' } }) });
    const blocked = await call({ root, tool: 'task', hasUI: true, answer: true });

    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain('Every call that would need a human to confirm it is denied');
  });

  test('a tool name that omp adds later asks too', async () => {
    const blocked = await call({ root: projectWith(), tool: 'brand_new_tool' });

    expect(blocked?.block).toBe(true);
  });
});
