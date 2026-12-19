import { SpawnUtility } from '@venizia/dev-configs/testing';
import { BunFormatter } from '@venizia/vulcan-okf';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `bun fmt --check` over the files matching `glob` under `root`, with the `bunfig.toml` found there:
 * the check that a file VULCAN rendered is already formatted. `cwd` is the project: its
 * `.configs/formatters/fmt.toml` is passed with `--config` when there is one, else the `[fmt]` of its bunfig.toml is in force.
 */
export const checkFiles = (opts: {
  root: string;
  glob: string;
}): { code: number; output: string } => {
  const configFlag = existsSync(join(opts.root, BunFormatter.FORMAT_CONFIG))
    ? [`--config=${BunFormatter.FORMAT_CONFIG}`]
    : [];
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, ...configFlag, 'fmt', '--no-script', '--check', opts.glob],
    cwd: opts.root,
  });

  return { code: result.exitCode ?? -1, output: `${result.stdout}${result.stderr}` };
};

/** Every package.json under `root`, sorted and laid out the way bun fmt wants. */
export const checkManifests = (opts: { root: string }): { code: number; output: string } => {
  return checkFiles({ root: opts.root, glob: '**/package.json' });
};

/** The types the lint scope formats (make/fmt.mk): everything bun fmt supports except Markdown. */
export const FORMATTED_GLOB = '**/*.{ts,mts,tsx,js,mjs,json,jsonc,yml,yaml,css,html,vue}';
