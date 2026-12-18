import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';

const ROOT = join(import.meta.dir, '..', '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'checks', 'check-project-names.ts');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const run = (opts: { root: string }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, SCRIPT, '--root', opts.root],
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return { code: result.exitCode, stderr: result.stderr.toString() };
};

const plant = (opts: { files: Record<string, string> }): string => {
  const root = mkdtempSync(join(tmpdir(), 'vulcan-names-'));

  roots.push(root);

  for (const [path, text] of Object.entries(opts.files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  return root;
};

test("VULCAN's own source names no project", () => {
  const result = run({ root: ROOT });

  expect(result.stderr).toBe('');
  expect(result.code).toBe(0);
});

test('a project name in src fails, naming the file and line; tests and fixtures may name them', () => {
  const root = plant({
    files: {
      'packages/okf/src/a.ts': 'export const a = 1;\n// the Ignis way\n',
      'packages/okf/src/__tests__/b.test.ts': "const name = '@venizia/ignis';\n",
      'packages/okf/src/__tests__/fixtures/c.ts': 'ARDOR\n',
    },
  });
  const result = run({ root });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain('packages/okf/src/a.ts:2');
  expect(result.stderr).not.toContain('b.test.ts');
  expect(result.stderr).not.toContain('fixtures/c.ts');
});

test('the registry of published presets may name the frameworks; the same names elsewhere in src still fail', () => {
  const root = plant({
    files: {
      'packages/atlas/src/tools/common/official-presets.ts': "export const id = 'ignis';\n",
      'packages/atlas/src/tools/other.ts': "export const id = 'ignis';\n",
    },
  });
  const result = run({ root });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain('packages/atlas/src/tools/other.ts:1');
  expect(result.stderr).not.toContain('official-presets.ts');
});

test('the board package may import the frameworks; any other mention there, or an import elsewhere, fails', () => {
  const root = plant({
    files: {
      'packages/board/src/a.ts':
        "import { BaseApplication } from '@venizia/ignis';\n// the IGNIS way\n",
      'packages/okf/src/b.ts': "import { x } from '@venizia/ignis';\n",
    },
  });
  const result = run({ root });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain('packages/board/src/a.ts:2');
  expect(result.stderr).not.toContain('packages/board/src/a.ts:1');
  expect(result.stderr).toContain('packages/okf/src/b.ts:1');
});

test('what VULCAN ships under base/ names no project either', () => {
  const root = plant({
    files: { 'packages/cli/base/skills/syncing/SKILL.md': '# Syncing\n\nThe ARDOR way.\n' },
  });
  const result = run({ root });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain('packages/cli/base/skills/syncing/SKILL.md:3');
});

test('the venizia pack may name the frameworks; another file under base/ still fails', () => {
  const root = plant({
    files: {
      'packages/cli/base/rules/process/facts/V-P00-004.md':
        '---\nid: V-P00-004\npacks: [venizia]\n---\n\nUse IGNIS and ARDOR fully.\n',
      'packages/cli/base/rules/process/facts/V-P-99.md':
        '---\nid: V-P-99\n---\n\nUse IGNIS fully.\n',
      'packages/cli/base/packs/other.md': 'Use IGNIS fully.\n',
    },
  });
  const result = run({ root });

  expect(result.code).toBe(1);
  expect(result.stderr).toContain('packages/cli/base/packs/other.md:1');
  expect(result.stderr).toContain('packages/cli/base/rules/process/facts/V-P-99.md');
  expect(result.stderr).not.toContain('V-P00-004');
});
