import { DefaultRestDataProvider, RequestTypes } from '@venizia/ardor';
import type { INetworkResponse, IRestRequestOptions } from '@venizia/ardor';
import { ConstClass } from '@venizia/ignis-helpers/common';
import { getError, Parser } from '@venizia/ignis-helpers/core';
import { BoardLists, BoardTabs } from '../state/lists.ts';
import { BoardView } from '../state/view.ts';
import { BoardSnapshot } from './snapshot.ts';

/** The lists the page reads through ra-core: the work of a tab, what waits on the owner, and the latest lines. */
export class BoardResources extends ConstClass {
  static readonly WORK = 'flows';
  static readonly NEEDS = 'needs';
  static readonly LINES = 'lines';
}

/**
 * What every `ListBase` of the page passes: no sort field, since each list keeps the board's own order, no paging,
 * and nothing in the address or the store.
 */
export const BOARD_LIST = {
  sort: { field: '', order: 'ASC' },
  perPage: 0,
  disableSyncWithLocation: true,
  storeKey: false,
} as const;

/**
 * ra-core's reads answered from the board snapshot, never the network: the board is read-only and its file has no
 * server. Every method above `request` stays the base provider's, so a list is `{ data, total }` from `filter.where`
 * (`tab`, `agent`, `search`, and `now` for the work). Only a list of a known resource is answered; a sort is refused,
 * and `skip` and `limit` page the rows.
 */
export class BoardDataProvider extends DefaultRestDataProvider {
  protected override request(opts: IRestRequestOptions): Promise<INetworkResponse> {
    const filter = Parser.isPlainRecord(opts.query?.['filter']) ? opts.query['filter'] : {};

    if (
      opts.type !== RequestTypes.GET_LIST ||
      !BoardResources.isValid(opts.resource) ||
      filter['order'] !== undefined
    ) {
      return Promise.reject(
        getError({
          message: `the board answers only unsorted lists of ${BoardResources.values().join(', ')}: not ${opts.type} ${opts.resource}`,
        }),
      );
    }

    const data = BoardSnapshot.get();
    const views = BoardView.flowsOf({ data, showAll: false });
    const where = Parser.isPlainRecord(filter['where']) ? filter['where'] : {};
    const agent = typeof where['agent'] === 'string' ? where['agent'] : null;
    const search = typeof where['search'] === 'string' ? where['search'] : '';
    const now = typeof where['now'] === 'number' ? where['now'] : Date.now();
    let rows: { id: string }[];

    if (opts.resource === BoardResources.NEEDS) {
      rows = BoardLists.needsOf({ views, agent, search, now });
    } else if (opts.resource === BoardResources.LINES) {
      const events = BoardView.eventsOf({ data, showAll: false });

      rows = BoardLists.tickerOf({ data, events, agent, search });
    } else {
      const tab = BoardTabs.isValid(where['tab']) ? where['tab'] : BoardTabs.RUNNING;

      rows = BoardLists.rowsOf({ views, query: { tab, agent, search }, now });
    }

    const skip = typeof filter['skip'] === 'number' ? filter['skip'] : 0;
    const limit = typeof filter['limit'] === 'number' ? filter['limit'] : rows.length;

    return Promise.resolve({ data: rows.slice(skip, skip + limit), total: rows.length });
  }
}
