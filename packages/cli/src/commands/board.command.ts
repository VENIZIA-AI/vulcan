import type { ICommandContext } from '../common/index.ts';
import { BoardDispatch } from '../board/dispatch.ts';

export const runBoardCommand = async (opts: ICommandContext): Promise<number> =>
  BoardDispatch.run(opts);
