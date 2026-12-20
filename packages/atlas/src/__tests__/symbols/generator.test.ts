import { ProjectConfig } from '#src/common/project-config';
import { SymbolsCommand } from '#src/symbols/command';
import { AtlasSymbols } from '#src/symbols/generator';
import { describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { IGNIS_IS_BUILT, IGNIS_ROOT } from '../helpers/ignis-root.helper.ts';

describe('AtlasSymbols.sourcePathOf', () => {
  test('maps a dist/cjs declaration back to its source file', () => {
    expect(
      AtlasSymbols.sourcePathOf({ distPath: 'packages/helpers/dist/cjs/modules/base.d.ts' }),
    ).toBe('packages/helpers/src/modules/base.ts');
  });

  test('maps a dist/esm declaration back to the same source file', () => {
    expect(
      AtlasSymbols.sourcePathOf({ distPath: 'packages/helpers/dist/esm/modules/base.d.ts' }),
    ).toBe('packages/helpers/src/modules/base.ts');
  });

  test('maps a flat dist declaration back to its source file', () => {
    expect(AtlasSymbols.sourcePathOf({ distPath: 'packages/core-server/dist/index.d.ts' })).toBe(
      'packages/core-server/src/index.ts',
    );
  });

  test('maps a .d.mts and a .d.cts declaration to its .mts and .cts source', () => {
    expect(AtlasSymbols.sourcePathOf({ distPath: 'packages/x/dist/util.d.mts' })).toBe(
      'packages/x/src/util.mts',
    );
    expect(AtlasSymbols.sourcePathOf({ distPath: 'packages/x/dist/util.d.cts' })).toBe(
      'packages/x/src/util.cts',
    );
  });

  test('leaves a path with no dist segment alone', () => {
    expect(AtlasSymbols.sourcePathOf({ distPath: 'node_modules/zod/index.d.ts' })).toBeUndefined();
  });
});

describe('AtlasSymbols.collapseSignature', () => {
  test('collapses a multi-line declaration onto one line', () => {
    const collapsed = AtlasSymbols.collapseSignature({
      text: 'getError(opts: {\n  message: string;\n}): ApplicationError',
    });

    expect(collapsed).toBe('getError(opts: { message: string; }): ApplicationError');
  });

  test('strips the export and declare modifiers and the trailing semicolon', () => {
    expect(AtlasSymbols.collapseSignature({ text: 'export declare const answer: number;' })).toBe(
      'const answer: number',
    );
  });

  test('caps the signature at 300 characters', () => {
    const collapsed = AtlasSymbols.collapseSignature({ text: 'x'.repeat(500) });

    expect(collapsed.length).toBe(300);
  });
});

// Reading every package's .d.ts takes tens of seconds, so only this test pays for the whole surface.
const WHOLE_SURFACE_TIMEOUT_MS = 300_000;

// No committed table to compare with since 0.2.0 (symbols are read when asked): this pins the
// renderer over IGNIS's real build instead.
describe.skipIf(!IGNIS_IS_BUILT || !existsSync(join(IGNIS_ROOT, '.agents/vulcan.manifest.json')))(
  'AtlasSymbols.render',
  () => {
    test(
      "renders IGNIS's live packages, each mapped to its npm name",
      async () => {
        const packages = ProjectConfig.readAtlasProject({ root: IGNIS_ROOT })
          .packages.filter((entry) => {
            return !entry.retired;
          })
          .map((entry) => {
            return entry.dir;
          });
        const rendered = await AtlasSymbols.render({ repoRoot: IGNIS_ROOT, packages });
        const { packageMap, symbols } = JSON.parse(rendered);

        expect(symbols.length).toBeGreaterThan(0);
        expect(
          packageMap.find((entry: { dir: string }) => {
            return entry.dir === 'core-server';
          })?.name,
        ).toBe('@venizia/ignis');
      },
      WHOLE_SURFACE_TIMEOUT_MS,
    );
  },
);

describe('SymbolsCommand.run', () => {
  test('a subcommand word prints the usage naming it and exits 2; a flag is ignored', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {});

    try {
      const actual1 = await SymbolsCommand.run({ command: 'gen' });
      expect(actual1).toBe(2);
      expect(error).toHaveBeenCalledWith(
        "usage: vulcan atlas symbols (no subcommand: 'gen' is not one)",
      );
      error.mockClear();

      // A flag gets past the argument check: whatever happens next is not the usage.
      try {
        await SymbolsCommand.run({ command: '--help' });
        // eslint-disable-next-line @venizia/no-silent-catch -- the real command reads the project; only the usage line matters here
      } catch {
        // The real command reads the project; only the usage line matters here.
      }

      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});
