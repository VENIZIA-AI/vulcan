import { DefaultRestDataProvider } from '@venizia/ardor';
import type { INetworkResponse, IRestRequestOptions } from '@venizia/ardor';
import { Parser } from '@venizia/ignis-helpers/core';
import { BoardLists, BoardTabs } from '../state/lists.ts';
import { BoardView } from '../state/view.ts';
import { BoardSnapshot } from './snapshot.ts';

/** The lists the page reads through ra-core: the work of a tab, what waits on the owner, and the latest lines. */
export const BoardResources = {
  WORK: 'flows',
  NEEDS: 'needs',
  LINES: 'lines',
} as const;

/**
 * ra-core's reads answered from the board snapshot, never the network: the board is read-only and its file has no
 * server. Every method above `request` stays the base provider's, so a list is `{ data, total }` from `filter.where`
 * (`tab`, `agent`, `search`).
 */
export class BoardDataProvider extends DefaultRestDataProvider {
  protected override request(opts: IRestRequestOptions): Promise<INetworkResponse> {
    const data = BoardSnapshot.get();
    const views = BoardView.flowsOf({ data, showAll: false });
    const filter = Parser.isPlainRecord(opts.query?.['filter']) ? opts.query['filter'] : {};
    const where = Parser.isPlainRecord(filter['where']) ? filter['where'] : {};
    const agent = typeof where['agent'] === 'string' ? where['agent'] : null;
    const search = typeof where['search'] === 'string' ? where['search'] : '';
    let rows: { id: string }[];

    if (opts.resource === BoardResources.NEEDS) {
      rows = BoardLists.needsOf({ views, agent, search });
    } else if (opts.resource === BoardResources.LINES) {
      const events = BoardView.eventsOf({ data, showAll: false });

      rows = BoardLists.tickerOf({ data, events, agent, search });
    } else {
      const tab = BoardTabs.isValid(where['tab']) ? where['tab'] : BoardTabs.RUNNING;

      rows = BoardLists.rowsOf({ views, query: { tab, agent, search }, now: Date.now() });
    }

    return Promise.resolve({ data: rows, total: rows.length });
  }
}
