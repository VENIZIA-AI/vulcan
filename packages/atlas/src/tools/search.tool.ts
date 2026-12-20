import { AtlasConstants } from '#src/common/index';
import type { TCorpus } from '#src/common/index';
import type { IToolHandler } from '#src/protocol/common/index';
import type { IChunkIndex, IHit } from '#src/search/common/index';
import type { ISymbolBrief, ISymbolIndex } from '#src/symbols/index';
import { z } from 'zod';
import { SearchInputSchema, ToolInput, ToolTriggers } from './common/index.ts';

const DESCRIPTION =
  'Search the wiki, changelogs and knowledge bundle for chunks matching a keyword query, ranked ' +
  "by relevance. Each hit's `score` is bm25 times authority, lower is better, and compares only the hits " +
  "of one source in one response: several sources' hits take turns, the project's own first. The reply size budget can return fewer hits than `limit` - page with " +
  '`offset: nextOffset` (present only when more hits remain) to see every hit exactly once. When ' +
  'atlas serves several sources, `source` restricts the hits to one of them.';

// Built once at module load - `z.toJSONSchema` is pure over the schema, so a guarded tool that
// re-resolves its store on every call never needs to rebuild this.
const INPUT_JSON_SCHEMA = z.toJSONSchema(SearchInputSchema);

type TSearchCorpus = z.infer<typeof SearchInputSchema>['corpus'];

interface ISearchToolResponse {
  total: number;
  returned: number;
  symbol?: ISymbolBrief;
  hits: IHit[];
  nextOffset?: number;
}

/** The query as one word, or `undefined` for prose - a multi-word query never names a symbol. */
const identifierOf = (opts: { query: string }): string | undefined => {
  const tokens = opts.query.trim().split(/\s+/);

  return tokens.length === 1 ? tokens[0] : undefined;
};

/** The first exact match for a single-identifier query; absent for prose, or a name no table knows. */
const symbolBriefOf = async (opts: {
  symbols?: ISymbolIndex;
  query: string;
}): Promise<ISymbolBrief | undefined> => {
  const identifier = identifierOf({ query: opts.query });

  if (!opts.symbols || identifier === undefined) {
    return undefined;
  }

  await opts.symbols.ready();

  const [record] = opts.symbols.lookup({ name: identifier });

  if (!record) {
    return undefined;
  }

  return {
    name: record.name,
    package: record.package,
    specifier: record.specifier,
    category: record.category,
    file: record.file,
    line: record.line,
  };
};

/** `'all'` (or omitted) means no corpus filter; every other value is already a `TCorpus`. */
const corpusFilterOf = (opts: { corpus?: TSearchCorpus }): TCorpus | undefined => {
  if (opts.corpus === undefined || opts.corpus === 'all') {
    return undefined;
  }

  return opts.corpus;
};

/**
 * `nextOffset` is where this page's own hits end, not `offset + limit` - the budget below can
 * return fewer hits than `limit`, and a caller that paged by `offset + limit` instead would skip
 * every hit the budget trimmed. Absent once there is nothing left to page to.
 */
const responseOf = (opts: {
  total: number;
  hits: IHit[];
  offset: number;
  symbol?: ISymbolBrief;
}): ISearchToolResponse => {
  const { total, hits, offset, symbol } = opts;
  const nextOffset = offset + hits.length;
  const response: ISearchToolResponse = symbol
    ? { total, returned: hits.length, symbol, hits }
    : { total, returned: hits.length, hits };

  return nextOffset < total ? { ...response, nextOffset } : response;
};

/** Drops trailing hits until the JSON reply fits `SEARCH_BUDGET_CHARS`; `total` and `symbol` are left untouched, and the last hit always survives. */
const withinBudget = (opts: {
  total: number;
  hits: IHit[];
  offset: number;
  symbol?: ISymbolBrief;
}): ISearchToolResponse => {
  const { total, offset, symbol } = opts;
  const hits = [...opts.hits];
  let response = responseOf({ total, hits, offset, symbol });

  while (hits.length > 1 && JSON.stringify(response).length > AtlasConstants.SEARCH_BUDGET_CHARS) {
    hits.pop();
    response = responseOf({ total, hits, offset, symbol });
  }

  return response;
};

export class SearchTool {
  static build(opts: {
    store: IChunkIndex;
    symbols?: ISymbolIndex;
    /** The projects the server serves, named in the description. */
    projects?: string;
  }): IToolHandler {
    return {
      definition: {
        name: 'search',
        description: `${ToolTriggers.search({ projects: opts.projects })} ${DESCRIPTION}`,
        inputSchema: INPUT_JSON_SCHEMA,
      },
      call: async ({ args }) => {
        const input = ToolInput.parse({ schema: SearchInputSchema, args });
        const offset = input.offset ?? 0;
        const result = opts.store.search({
          query: input.query,
          corpus: corpusFilterOf({ corpus: input.corpus }),
          source: input.source,
          limit: input.limit ?? AtlasConstants.SEARCH_DEFAULT_LIMIT,
          offset,
        });

        const symbol = await symbolBriefOf({ symbols: opts.symbols, query: input.query });

        return withinBudget({
          total: result.total,
          hits: result.hits,
          offset,
          symbol,
        });
      },
    };
  }
}
