import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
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

const call = (opts: {
  root: string;
  tool: string;
  input?: Record<string, unknown>;
  cwd?: string;
  hasUI?: boolean;
  answer?: boolean;
}) => {
  return handlerOf()(
    { toolName: opts.tool, input: opts.input ?? {} },
    {
      cwd: opts.cwd ?? opts.root,
      hasUI: opts.hasUI ?? false,
      ui: {
        confirm: async () => {
          return opts.answer ?? false;
        },
      },
    },
  );
};

describe('a tool of omp that the guards do not know asks, as on Antigravity', () => {
  test('the list of omp 19.0.1: the covered three go to the guards, the safe ones pass, every other asks', async () => {
    const root = projectWith();
    const rest = fixture.tools.filter((name) => {
      return !COVERED.includes(name) && !SAFE.includes(name);
    });

    expect(
      SAFE.every((name) => {
        return fixture.tools.includes(name);
      }),
    ).toBe(true);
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

    const accepted = await call({ root, tool: 'task', hasUI: true, answer: true });

    expect(accepted).toBeUndefined();
    const declined = await call({ root, tool: 'task', hasUI: true, answer: false });

    expect(declined?.block).toBe(true);
  });

  test('a held ask (guard.asks: deny) denies it without asking', async () => {
    const root = projectWith({ manifest: guardManifest({ guard: { asks: 'deny' } }) });
    const blocked = await call({ root, tool: 'task', hasUI: true, answer: true });

    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain('Every call that would need a human to confirm it is denied');
  });

  test('a tool name that omp adds later asks too, and the reason names the tool and no agent', async () => {
    const blocked = await call({ root: projectWith(), tool: 'brand_new_tool' });

    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("'brand_new_tool'");
    expect(blocked?.reason).not.toMatch(/omp|pi\b/);
  });

  test('a case variant of a covered or safe name is not that tool: it asks', async () => {
    const root = projectWith();

    for (const tool of ['Bash', 'READ', 'bash ']) {
      const result = await call({ root, tool });

      expect(result?.block, tool).toBe(true);
    }
  });

  test('a safe tool passes where every ask is held', async () => {
    const root = projectWith({ manifest: guardManifest({ guard: { asks: 'deny' } }) });

    const result = await call({ root, tool: 'read', hasUI: true });

    expect(result).toBeUndefined();
  });
});

describe('the MCP tools of omp', () => {
  test('the atlas tools of VULCAN pass by their exact names, and the list is the tools atlas registers', async () => {
    const root = projectWith();
    const toolsFolder = join(PACKAGE_ROOT, '..', 'atlas', 'src', 'tools');
    const names = readdirSync(toolsFolder)
      .filter((file) => {
        return file.endsWith('.tool.ts');
      })
      .flatMap((file) => {
        const match = /definition:\s*\{\s*name:\s*'(\w+)'/.exec(
          readFileSync(join(toolsFolder, file), 'utf8'),
        );

        return match?.[1] === undefined ? [] : [match[1]];
      });

    // Each tool atlas registers (`definition.name` of a `tools/*.tool.ts`), the names `vulcan atlas tools` lists.
    expect(names.length).toBeGreaterThanOrEqual(7);

    const source = readFileSync(join(PACKAGE_ROOT, 'base/extensions/vulcan-guards.ts'), 'utf8');
    const listed = [
      ...(/static readonly ATLAS = \[([^\]]*)\]/.exec(source)?.[1] ?? '').matchAll(/'(\w+)'/g),
    ].map((match) => {
      return match[1];
    });

    expect([...listed].sort()).toEqual([...names].sort());

    for (const name of names) {
      const result = await call({ root, tool: `mcp__atlas_${name}` });

      expect(result, name).toBeUndefined();
    }
  });

  test('every other MCP tool asks, a server named atlas_x and a tool atlas does not have included', async () => {
    const root = projectWith();

    for (const tool of [
      'mcp__atlas_x_search',
      'mcp__atlas_delete',
      'mcp__github_create_issue',
      'mcp__atlas',
    ]) {
      const blocked = await call({ root, tool });

      expect(blocked?.block, tool).toBe(true);
      expect(blocked?.reason, tool).toContain(`'${tool}'`);
    }
  });
});

describe('a call is judged in the folder omp runs it in', () => {
  const GUARDS = '.omp/hooks/pre/vulcan-guards.ts';

  const subfolderProject = () => {
    const root = projectWith();

    mkdirSync(join(root, '.omp', 'hooks', 'pre'), { recursive: true });
    mkdirSync(join(root, 'pkg', 'src'), { recursive: true });

    return root;
  };

  test('rm of a protected file with the bash cwd of its folder is denied, as the same file by its root path is', async () => {
    const root = subfolderProject();

    const direct = await call({ root, tool: 'bash', input: { command: `rm ${GUARDS}` } });
    const named = await call({
      root,
      tool: 'bash',
      input: { command: 'rm vulcan-guards.ts', cwd: '.omp/hooks/pre' },
    });
    const absolute = await call({
      root,
      tool: 'bash',
      input: { command: 'rm vulcan-guards.ts', cwd: join(root, '.omp/hooks/pre') },
    });

    for (const result of [direct, named, absolute]) {
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain('V-B01-001');
    }
  });

  test('a bash command with a cwd that is not text is not read: it asks', async () => {
    const blocked = await call({
      root: projectWith(),
      tool: 'bash',
      input: { command: 'ls', cwd: 42 },
    });

    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain('could not read');
  });

  test('a relative write or edit from a session started in a subfolder is resolved there', async () => {
    const root = subfolderProject();
    const cwd = join(root, '.omp', 'hooks');

    for (const tool of ['write', 'edit']) {
      const protectedFile = await call({
        root,
        cwd,
        tool,
        input: { path: 'pre/vulcan-guards.ts' },
      });

      expect(protectedFile?.block, tool).toBe(true);
      expect(protectedFile?.reason, tool).toContain('V-B01-001');
    }

    // The same relative name from a folder of the project is a file of the project: it passes.
    const inside = await call({
      root,
      cwd: join(root, 'pkg'),
      tool: 'write',
      input: { path: 'src/a.ts', content: 'x' },
    });

    expect(inside).toBeUndefined();
  });

  test('a relative write that climbs out of the project from a subfolder is outside', async () => {
    const root = subfolderProject();
    const blocked = await call({
      root,
      cwd: join(root, 'pkg'),
      tool: 'write',
      input: { path: '../../outside-of-the-project.txt', content: 'x' },
    });

    expect(blocked?.block).toBe(true);
  });

  test('everything omp loads as code is protected, not only the two files sync writes', async () => {
    const root = subfolderProject();

    for (const path of [
      '.omp/hooks/post/x.ts',
      '.omp/hooks/pre/other.ts',
      '.omp/extensions/x.ts',
      '.pi/extensions/x.ts',
    ]) {
      const blocked = await call({ root, tool: 'write', input: { path, content: 'x' } });

      expect(blocked?.block, path).toBe(true);
      expect(blocked?.reason, path).toContain('V-B01-001');
    }
  });
});
