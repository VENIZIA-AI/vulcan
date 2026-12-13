import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { HookConstants } from '../../../packages/cli/src/hooks/common/constants.ts';

const ROOT = join(import.meta.dir, '../../..');
const GLOB = '**/*.{ts,mts,tsx,js,mjs,json,jsonc,yml,yaml,css,html,vue}';
// Written by sync in bun fmt's own style (see .prettierignore), so a formatter run does not change them.
const GENERATED = ['.agents/atlas.manifest.json', '.agents/vulcan.manifest.json'];

describe('no formatter run rewrites a file the guards read their policy from', () => {
  test('bun fmt over the root files lists none of the protected ones', () => {
    const run = Bun.spawnSync(
      [
        process.execPath,
        'fmt',
        '--no-script',
        '--list-files',
        GLOB,
        '--ignore-pattern',
        'packages/**',
      ],
      { cwd: ROOT },
    );
    const listed = run.stdout
      .toString()
      .split('\n')
      .filter((file) => file !== '' && !GENERATED.includes(file));
    const globs = HookConstants.PROTECTED_FILES.map((pattern) => new Bun.Glob(pattern));

    expect(run.exitCode).toBe(0);
    expect(listed).toContain('scripts/release/release.ts');
    expect(listed.filter((file) => globs.some((glob) => glob.match(file)))).toEqual([]);
  });
});
