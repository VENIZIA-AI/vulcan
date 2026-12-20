import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bunfig } from '../../create/bunfig.ts';

const SORT_IMPORTS =
  '[fmt.sortImports]\nnewlinesBetween = false\ngroups = [\n  [\n    "subpath",\n    "internal",\n  ],\n  [\n    "builtin",\n    "external",\n  ],\n  [\n    "parent",\n    "sibling",\n    "index",\n  ],\n  "unknown",\n]\n';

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

describe("the VULCAN repository's own settings", () => {
  // Its bare `bun test` keeps temp folders in the repo and starts without the guard choices of the shell that runs it;
  // its format settings are in .configs/formatters/fmt.toml, which every `bun fmt` call passes with `--config`.
  const root = join(import.meta.dir, '..', '..', '..', '..', '..');

  test('bunfig.toml keeps the telemetry line and the test preloads, and no [fmt]', () => {
    const text = readFileSync(join(root, 'bunfig.toml'), 'utf8');

    expect(text).toContain('telemetry = false');
    expect(text).not.toContain('[fmt]');
    expect(text).toContain('"@venizia/dev-configs/testing/tmpdir-preload"');
    expect(text).toContain('"./packages/cli/src/__tests__/helpers/guard-env.preload.ts"');
  });

  test('fmt.toml holds the format settings', () => {
    const text = readFileSync(join(root, '.configs/formatters/fmt.toml'), 'utf8');

    expect(text).toContain(
      '[fmt]\nprintWidth = 100\nsingleQuote = true\narrowParens = "always"\nflavor = "oxfmt"\n',
    );
    expect(text).toContain(SORT_IMPORTS);
  });
});
