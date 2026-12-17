import { join } from 'node:path';
import { runCli } from '../../../cli/src/__tests__/helpers/run.helper.ts';
import type { ICliResult } from '../../../cli/src/__tests__/helpers/run.helper.ts';

/** The board's own entry, run from its source: what `vulcan board show` and `vulcan board serve` run once built. */
export const BOARD_BIN = join(import.meta.dir, '..', 'entry', 'cli.ts');

/**
 * The built bundle, what a project runs. A process that serves must run it: Bun compiles the decorators IGNIS needs only
 * under the package's tsconfig, which it does not apply to the source from another working directory. Needs `make build`.
 */
export const BOARD_DIST = join(import.meta.dir, '..', '..', 'dist', 'cli.js');

/** `vulcan-board <args>` in a child process. */
export const runBoard = (opts: {
  args: string[];
  cwd: string;
  env?: Record<string, string>;
}): ICliResult => {
  return runCli({ ...opts, entry: BOARD_BIN });
};
