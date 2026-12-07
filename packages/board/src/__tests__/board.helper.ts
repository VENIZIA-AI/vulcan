import { join } from 'node:path';
import { runCli } from '../../../cli/src/__tests__/helpers/run.helper.ts';
import type { ICliResult } from '../../../cli/src/__tests__/helpers/run.helper.ts';

/** The board's own entry, run from its source: what `vulcan board show` and `vulcan board serve` run once built. */
export const BOARD_BIN = join(import.meta.dir, '..', 'entry', 'cli.ts');

/** `vulcan-board <args>` in a child process. */
export const runBoard = (opts: {
  args: string[];
  cwd: string;
  env?: Record<string, string>;
}): ICliResult => runCli({ ...opts, entry: BOARD_BIN });
