import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bunfig } from '../../create/bunfig.ts';

describe('Bunfig.render', () => {
  test('is two comment lines and telemetry = false: the format and lint settings are in .configs, not here', () => {
    expect(Bunfig.render()).toBe(
      [
        '# What only the root bunfig.toml can hold: bun test and the runtime read no other file.',
        '# The format and lint settings sit in .configs/formatters/fmt.toml and .configs/linters/lint.toml.',
        'telemetry = false',
        '',
      ].join('\n'),
    );
    expect(Bunfig.render()).not.toContain('[fmt]');
  });
});

describe("the VULCAN repository's own bunfig.toml", () => {
  // This repository stays on [fmt] in its bunfig.toml until its own lint and format move to the new layout; its bare `bun test`
  // keeps temp folders in the repo and starts without the guard choices of the shell that runs it.
  test('keeps its own [fmt] section and the test preloads', () => {
    const root = join(import.meta.dir, '..', '..', '..', '..', '..');
    const text = readFileSync(join(root, 'bunfig.toml'), 'utf8');

    expect(text).toContain('telemetry = false');
    expect(text).toContain(
      '[fmt]\nprintWidth = 100\nsingleQuote = true\narrowParens = "always"\nflavor = "oxfmt"\n',
    );
    expect(text).toContain(
      '[test]\npreload = ["@venizia/dev-configs/testing/tmpdir-preload", "./packages/cli/src/__tests__/helpers/guard-env.preload.ts"]\n',
    );
  });
});
