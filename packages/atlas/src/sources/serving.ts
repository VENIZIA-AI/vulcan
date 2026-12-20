import { PackageMap } from '#src/common/package-map';
import { TextValue } from '#src/common/text';
import type { IChunk } from '#src/corpus/index';
import { RpcError, RpcErrorCodes } from '#src/protocol/common/index';
import type {
  IChangelogRecord,
  IFolderHistory,
  IReleaseRecord,
  ReleaseStore,
} from '#src/releases/index';
import type { IHit } from '#src/search/common/index';
import type { ChunkStore } from '#src/search/store';
import type { ISymbolRecord, SymbolStore } from '#src/symbols/index';

/** `undefined` when exactly one candidate holds it; an error naming them when several do. */
const onlyOne = <T>(opts: { id: string; found: { source: string; value: T }[] }): T | undefined => {
  if (opts.found.length > 1) {
    throw new RpcError({
      code: RpcErrorCodes.INVALID_PARAMS,
      message: `id '${opts.id}' is in more than one source (${opts.found
        .map((entry) => {
          return entry.source;
        })
        .join(', ')}) - pass source`,
    });
  }

  return opts.found[0]?.value;
};

/**
 * One search index per source, served as one: a query runs in each, the sources' hits take turns, every
 * hit names its source; \`source\` narrows a search to one. Ids stay as each source writes them;
 * \`get\` needs \`source\` only when two sources hold the same id. With one source, every call passes
 * straight through.
 */
export class SourceChunks {
  private readonly sources: { name: string; chunks: () => ChunkStore }[];

  constructor(opts: { sources: { name: string; chunks: () => ChunkStore }[] }) {
    this.sources = opts.sources;
  }

  search(opts: {
    query: string;
    corpus?: IHit['corpus'];
    source?: string;
    limit: number;
    offset: number;
  }): {
    total: number;
    hits: IHit[];
  } {
    const { source: wanted, ...query } = opts;
    const searched = this.within({ source: wanted });

    if (wanted !== undefined && searched.length === 0) {
      throw new RpcError({
        code: RpcErrorCodes.INVALID_PARAMS,
        message: `unknown source '${wanted}'; known sources: ${this.sources
          .map((entry) => {
            return entry.name;
          })
          .join(', ')}`,
      });
    }

    // Each source answers its first offset+limit, so the merged page is exact.
    const results = searched.map((entry) => {
      return {
        source: entry.name,
        result: entry.chunks().search({ ...query, limit: query.offset + query.limit, offset: 0 }),
      };
    });
    // Each source has its own index, so its bm25 scores compare with its own hits only: the sources take turns, by the place of
    // a hit in its source, and the first source (the project) goes first.
    const merged = results
      .flatMap(({ source, result }) => {
        return result.hits
          .toSorted((left, right) => {
            return left.score - right.score;
          })
          .map((hit, place) => {
            return { place, hit: { ...hit, source } };
          });
      })
      .sort((left, right) => {
        return left.place - right.place;
      })
      .map((entry) => {
        return entry.hit;
      });

    return {
      total: results.reduce((sum, { result }) => {
        return sum + result.total;
      }, 0),
      hits: merged.slice(opts.offset, opts.offset + opts.limit),
    };
  }

  get(opts: { id: string; source?: string }): (IChunk & { source: string }) | undefined {
    const found = this.within({ source: opts.source }).flatMap((source) => {
      const value = source.chunks().get({ id: opts.id });

      return value === undefined
        ? []
        : [{ source: source.name, value: { ...value, source: source.name } }];
    });

    return onlyOne({ id: opts.id, found });
  }

  list(opts: { document: string; source?: string }): IChunk[] {
    const found = this.within({ source: opts.source }).flatMap((source) => {
      const value = source.chunks().list({ document: opts.document });

      return value.length === 0 ? [] : [{ source: source.name, value }];
    });

    return onlyOne({ id: opts.document, found }) ?? [];
  }

  private within(opts: { source?: string }): { name: string; chunks: () => ChunkStore }[] {
    return opts.source === undefined
      ? this.sources
      : this.sources.filter((source) => {
          return source.name === opts.source;
        });
  }
}

/**
 * One release table per source, served as one. A package belongs to exactly one source - its npm
 * name says which (C2); a directory or alias two sources share is an error naming the npm names.
 * Date windows span every source; every entry names its source.
 */
export class SourceReleases {
  private readonly sources: { name: string; releases: ReleaseStore }[];

  constructor(opts: { sources: { name: string; releases: ReleaseStore }[] }) {
    this.sources = opts.sources;
  }

  get emptyReason(): string {
    return this.reasonOf({
      read: (releases) => {
        return releases.emptyReason;
      },
    });
  }

  get noEntriesReason(): string {
    return this.reasonOf({
      read: (releases) => {
        return releases.noEntriesReason;
      },
    });
  }

  isEmpty(): boolean {
    return this.sources.every((source) => {
      return source.releases.isEmpty();
    });
  }

  packages(): string[] {
    return this.unionOf({
      read: (releases) => {
        return releases.packages();
      },
    });
  }

  declaredPackages(): string[] {
    return this.unionOf({
      read: (releases) => {
        return releases.declaredPackages();
      },
    });
  }

  livePackages(): string[] {
    return this.unionOf({
      read: (releases) => {
        return releases.livePackages();
      },
    });
  }

  entryDates(): string[] {
    return this.unionOf({
      read: (releases) => {
        return releases.entryDates();
      },
    }).reverse();
  }

  packageOf(opts: { package: string }): string {
    return this.ownerOf(opts)?.releases.packageOf(opts) ?? opts.package;
  }

  declares(opts: { package: string }): boolean {
    return this.ownerOf(opts)?.releases.declares(opts) ?? false;
  }

  versionsOf(opts: { package: string }): string[] {
    return this.ownerOf(opts)?.releases.versionsOf(opts) ?? [];
  }

  newestOf(opts: { package: string }): IReleaseRecord | undefined {
    return this.ownerOf(opts)?.releases.newestOf(opts);
  }

  releaseDateOf(opts: { package: string; version: string }): string | undefined {
    return this.ownerOf(opts)?.releases.releaseDateOf(opts);
  }

  releaseOrderOf(opts: { package: string; version: string }): number | undefined {
    return this.ownerOf(opts)?.releases.releaseOrderOf(opts);
  }

  codemodCommandOf(opts: { package: string }): string[] | undefined {
    return this.ownerOf(opts)?.releases.codemodCommandOf();
  }

  siteURLOf(opts: { package: string }): string | undefined {
    return this.ownerOf(opts)?.releases.siteURLOf();
  }

  folderHistoryOf(opts: { package: string }): IFolderHistory | undefined {
    return this.ownerOf(opts)?.releases.folderHistoryOf();
  }

  codemodPackagesOf(opts: { package: string }): string[] {
    return this.ownerOf(opts)?.releases.codemodPackagesOf() ?? [];
  }

  entriesBetween(opts: {
    package?: string;
    fromDate: string;
    toDate: string;
    includeFolded?: boolean;
    datedOnly?: boolean;
  }): IChangelogRecord[] {
    return this.tagged({
      package: opts.package,
      read: (store) => {
        return store.entriesBetween(opts);
      },
    });
  }

  entriesBetweenOrders(opts: {
    package?: string;
    fromOrder: number;
    toOrder: number;
    fromDate: string;
    toDate: string;
    includeFolded?: boolean;
    datedOnly?: boolean;
  }): IChangelogRecord[] {
    return this.tagged({
      package: opts.package,
      read: (store) => {
        return store.entriesBetweenOrders(opts);
      },
    });
  }

  /** What every source says, sorted and without repeats. */
  private unionOf(opts: { read: (releases: ReleaseStore) => string[] }): string[] {
    return [
      ...new Set(
        this.sources.flatMap((source) => {
          return opts.read(source.releases);
        }),
      ),
    ].sort((left, right) => {
      return TextValue.compare({ left, right });
    });
  }

  /** The reason of the only source, or each source's reason under its name. */
  private reasonOf(opts: { read: (releases: ReleaseStore) => string }): string {
    const [only] = this.sources;

    return this.sources.length === 1
      ? opts.read(only.releases)
      : this.sources
          .map((source) => {
            return `${source.name}: ${opts.read(source.releases)}`;
          })
          .join('; ');
  }

  /** The one source a package belongs to; with one source, that source, whatever it is asked. */
  private ownerOf(opts: { package: string }): { name: string; releases: ReleaseStore } | undefined {
    if (this.sources.length === 1) {
      return this.sources[0];
    }

    const owner = PackageMap.packageAcrossSources({
      value: opts.package,
      sources: this.sources.map((source) => {
        return {
          source: source.name,
          packageMap: source.releases.packageMapEntries(),
        };
      }),
    });

    return this.sources.find((source) => {
      return source.name === owner?.source;
    });
  }

  /** A package's entries from its source; without a package, every source's, newest first. */
  private tagged(opts: {
    package?: string;
    read: (store: ReleaseStore) => IChangelogRecord[];
  }): IChangelogRecord[] {
    const sources =
      opts.package === undefined
        ? this.sources
        : [this.ownerOf({ package: opts.package })].filter(
            (source): source is { name: string; releases: ReleaseStore } => {
              return source !== undefined;
            },
          );

    return sources
      .flatMap((source) => {
        return opts.read(source.releases).map((entry) => {
          return { ...entry, source: source.name };
        });
      })
      .sort((left, right) => {
        return TextValue.compare({ left: right.date, right: left.date });
      });
  }
}

/** One symbol store per source, served as one: every record names its source. */
export class SourceSymbols {
  private readonly sources: { name: string; symbols: SymbolStore }[];

  constructor(opts: { sources: { name: string; symbols: SymbolStore }[] }) {
    this.sources = opts.sources;
  }

  get emptyReason(): string {
    return this.sources
      .map((source) => {
        return `${source.name}: ${source.symbols.emptyReason}`;
      })
      .join('; ');
  }

  async ready(): Promise<void> {
    await Promise.all(
      this.sources.map((source) => {
        return source.symbols.ready();
      }),
    );
  }

  isEmpty(): boolean {
    return this.sources.every((source) => {
      return source.symbols.isEmpty();
    });
  }

  lookup(opts: { name: string; package?: string }): ISymbolRecord[] {
    return this.sources.flatMap((source) => {
      return source.symbols.lookup(opts).map((record) => {
        return { ...record, source: source.name };
      });
    });
  }

  suggest(opts: { name: string; limit?: number }): string[] {
    const names = [
      ...new Set(
        this.sources.flatMap((source) => {
          return source.symbols.suggest(opts);
        }),
      ),
    ];

    return opts.limit === undefined ? names : names.slice(0, opts.limit);
  }
}
