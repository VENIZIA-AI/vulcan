import { BoardSettings } from '../../board/settings.ts';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import type { IFoldedFlow } from '../../events/fold/types.ts';
import { EventSettings } from '../../events/settings.ts';

/** The flows of a project as the board folds them from its log, with no code host and no git user. */
export const statedFlows = (opts: { root: string; since: number }): IFoldedFlow[] => {
  const key = EventSettings.keyOf({ root: opts.root });
  const keyed = key === undefined ? {} : { key };
  const read = StatedLines.read({ root: opts.root, since: opts.since, ...keyed });
  const { owner } = BoardSettings.read({
    root: opts.root,
    readGitUser: () => {
      return undefined;
    },
  });

  return StatedLines.shown({ events: read.events, since: opts.since, owner, ...keyed }).flows;
};
