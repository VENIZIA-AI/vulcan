import { FlowId } from '../events/flow-id.ts';
import { EventStore } from '../events/store.ts';
import { StatedLines } from '../events/fold/stated-lines.ts';

/** What `@venizia/vulcan-board` reads of vulz.db: never migrated, never written. */
export class BoardStore {
  /** The path of the project's vulz.db. */
  static fileOf(opts: { root: string }): string {
    return EventStore.fileOf(opts);
  }

  /** The lines of the log since `since`, read with `migrate: false`: an older file is read as it is. */
  static lines(opts: {
    root: string;
    since: number;
    key?: string;
    skip?: Set<string>;
  }): ReturnType<typeof StatedLines.read> {
    return StatedLines.read({ ...opts, migrate: false });
  }

  /** The id as the board shows it: an older `F-n` becomes `VULZ-<key>-n` (`FlowId.canon`). */
  static canonOf(opts: { id: string; key?: string }): string {
    return FlowId.canon(opts);
  }

  /** The flows the lines state, as the board shows them (`StatedLines.shown`). */
  static shown(
    opts: Parameters<typeof StatedLines.shown>[0],
  ): ReturnType<typeof StatedLines.shown> {
    return StatedLines.shown(opts);
  }
}
