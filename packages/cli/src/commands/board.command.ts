import { BoardDispatch } from '../board/dispatch.ts';
import type { ICommandContext } from '../common/index.ts';

export const runBoardCommand = async (opts: ICommandContext): Promise<number> => {
  return BoardDispatch.run(opts);
};
