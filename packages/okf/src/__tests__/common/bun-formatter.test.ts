import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { BunFormatter } from '../../common/bun-formatter.ts';

const roots: string[] = [];

/** A project folder holding exactly `files`: no bunfig.toml above it that is not its own. */
const project = (opts: { files: Record<string, string> }): string => {
  const root = mkdtempSync(join(tmpdir(), 'okf-bun-formatter-'));

  roots.push(root);

  const entries = Object.entries(opts.files);

  for (const [path, content] of entries) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }

  return root;
};

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('BunFormatter.format', () => {
  const root = project({ files: {} });

  test('lays JSON out the way bun fmt does: short arrays of scalars on one line', () => {
    const text = `${JSON.stringify({ aliases: ['k', 'j'], empty: [] }, null, 2)}\n`;

    expect(BunFormatter.format({ text, file: 'table.json', root })).toBe(
      '{\n  "aliases": ["k", "j"],\n  "empty": []\n}\n',
    );
  });

  test('is a no-op on text that is already formatted', () => {
    const text = '{\n  "a": 1\n}\n';

    expect(BunFormatter.format({ text, file: 'table.json', root })).toBe(text);
  });

  // The repository's own bunfig.toml says singleQuote = true, so each project below says the opposite: a call that ignores the project's setting fails.
  test("formats with the project's fmt.toml, not with the settings found around it", () => {
    const withConfig = project({
      files: { [BunFormatter.FORMAT_CONFIG]: '[fmt]\nsingleQuote = false\n' },
    });

    expect(BunFormatter.format({ text: "const a = 'x';\n", file: 'a.ts', root: withConfig })).toBe(
      'const a = "x";\n',
    );
  });

  test('a project without fmt.toml is formatted by its own bunfig.toml, wherever the process runs', () => {
    const withBunfig = project({ files: { 'bunfig.toml': '[fmt]\nsingleQuote = false\n' } });

    expect(BunFormatter.format({ text: "const a = 'x';\n", file: 'a.ts', root: withBunfig })).toBe(
      'const a = "x";\n',
    );
  });
});
