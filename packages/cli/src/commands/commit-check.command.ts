import { CommitCheck } from '../commit/index.ts';
import type { ICommandContext } from '../common/index.ts';

export const runCommitCheckCommand = async (opts: ICommandContext): Promise<number> => {
  return CommitCheck.run(opts);
};
