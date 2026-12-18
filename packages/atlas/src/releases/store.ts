import { BaseHelper } from '#src/common/helper';
import { PackageMap } from '#src/common/package-map';
import type { IPackageMapEntry } from '#src/common/package-map';
import { TextValue } from '#src/common/text';
import { ChangelogLayouts } from './common/index.ts';
import type {
  IChangelogRecord,
  IFolderHistory,
  IReleaseRecord,
  IReleaseTable,
} from './common/index.ts';

/**
 * The generated release table in memory: which versions of a package exist, when each shipped, and
 * which changelog entries fall between two dates. One instance per server - the table never
 * changes while the process runs.
 */
export class ReleaseStore extends BaseHelper {
  private readonly releases = new Map<string, IReleaseRecord[]>();
  private readonly changelogs: IChangelogRecord[];
  private readonly live: string[];
  private readonly codemod: string[] | undefined;
  private readonly siteUrl: string | undefined;
  private readonly codemodPackages: string[];
  private readonly history: IFolderHistory | undefined;
  private readonly packageMap: IPackageMapEntry[];
  /** What `version` and `changes` say when the table holds no release. */
  readonly emptyReason: string;
  /** What `changes` says when the table holds no dated changelog entry. */
  readonly noEntriesReason: string;

  constructor(opts: {
    table: IReleaseTable;
    emptyReason?: string;
    noEntriesReason?: string;
    /** The source project's `knowledge.codemodCommand`: what runs the codemods its migrations name. */
    codemodCommand?: string[];
    /** The source project's `knowledge.siteUrl`: where its wiki is, so a step can name its upgrade guide. */
    siteUrl?: string;
    /** The npm names of the source project's packages, from its validated manifest: where its codemod runner may be installed. */
    codemodPackages?: string[];
    /** The source's version folders at HEAD and at its tags: what `migrate` diffs. */
    folderHistory?: IFolderHistory;
  }) {
    super({ scope: ReleaseStore.name });

    this.codemod = opts.codemodCommand;
    this.siteUrl = opts.siteUrl;
    this.codemodPackages = opts.codemodPackages ?? [];
    this.history = opts.folderHistory;
    this.packageMap = opts.table.packageMap;
    this.emptyReason = opts.emptyReason ?? 'no releases';
    this.noEntriesReason = opts.noEntriesReason ?? 'no dated changelog entries';

    const tableReleasesEntries = Object.entries(opts.table.releases ?? {});

    // The table is keyed by directory; the store by npm name, the identity every answer carries.
    const nameOf = (dir: string): string => {
      return PackageMap.packageOfDirectory({ dir, packageMap: this.packageMap });
    };

    for (const [dir, records] of tableReleasesEntries) {
      this.releases.set(nameOf(dir), records);
    }

    // Newest first, so every window answers in that order without re-sorting.
    this.changelogs = [...(opts.table.changelogs ?? [])]
      .map((entry) => {
        return { ...entry, packages: entry.packages.map(nameOf) };
      })
      .sort((left, right) => {
        return TextValue.compare({ left: right.date, right: left.date });
      });
    this.live = [...opts.table.livePackages].map(nameOf).sort((left, right) => {
      return TextValue.compare({ left, right });
    });
  }

  /** Whether no table was loaded at all - distinct from a table that simply does not carry a package. */
  isEmpty(): boolean {
    return this.releases.size === 0 && this.changelogs.length === 0;
  }

  /** Every package the release table knows, sorted. */
  packages(): string[] {
    return [...this.releases.keys()].sort((left, right) => {
      return TextValue.compare({ left, right });
    });
  }

  /** Every package released or declared in the package list, sorted. */
  declaredPackages(): string[] {
    return [
      ...new Set([
        ...this.releases.keys(),
        ...this.packageMap.map((entry) => {
          return entry.name;
        }),
      ]),
    ].sort((left, right) => {
      return TextValue.compare({ left, right });
    });
  }

  /** Every date a changelog entry carries, newest first, each date once. */
  entryDates(): string[] {
    return [
      ...new Set(
        this.changelogs.map((record) => {
          return record.date;
        }),
      ),
    ];
  }

  /** The table's package map - how a composite of sources routes a package to its owner. */
  packageMapEntries(): IPackageMapEntry[] {
    return this.packageMap;
  }

  /** A package a tool was asked about, as its npm name - what the store is keyed by. */
  packageOf(opts: { package: string }): string {
    return PackageMap.packageOfQuery({ value: opts.package, packageMap: this.packageMap });
  }

  /** Whether the package is declared in the project's package list or has a release - released or not. */
  declares(opts: { package: string }): boolean {
    const name = this.packageOf(opts);

    return (
      this.releases.has(name) ||
      this.packageMap.some((entry) => {
        return entry.name === name;
      })
    );
  }

  /** The packages that exist today. */
  livePackages(): string[] {
    return this.live;
  }

  /** Every known version of one package, newest first; an unknown package has none. */
  versionsOf(opts: { package: string }): string[] {
    return this.recordsOf(opts).map((record) => {
      return record.version;
    });
  }

  /** The date one version shipped on, or `undefined` when the table never saw it. */
  releaseDateOf(opts: { package: string; version: string }): string | undefined {
    return this.recordsOf(opts).find((record) => {
      return record.version === opts.version;
    })?.date;
  }

  /** The newest release of one package, or `undefined` when the table never saw it. */
  newestOf(opts: { package: string }): IReleaseRecord | undefined {
    return this.recordsOf(opts)[0];
  }

  /**
   * The changelog entries in `fromDate < date <= toDate`, newest first. The lower bound is open so
   * the release that opens a window is not counted twice; the upper bound is closed so the release
   * that closes it carries its own entries.
   */
  entriesBetween(opts: {
    package?: string;
    fromDate: string;
    toDate: string;
    includeFolded?: boolean;
    datedOnly?: boolean;
  }): IChangelogRecord[] {
    const wanted =
      opts.package === undefined ? undefined : this.packageOf({ package: opts.package });

    return ReleaseStore.standIn({
      includeFolded: opts.includeFolded,
      datedOnly: opts.datedOnly,
      hits: this.changelogs.filter((entry) => {
        if (entry.date <= opts.fromDate || entry.date > opts.toDate) {
          return false;
        }

        return wanted === undefined || entry.packages.includes(wanted);
      }),
    });
  }

  /**
   * A dated file a version folder covers is left out of a window only when that folder's items are in it: the folder is
   * then the final form of the change. A window that does not reach them keeps the dated file, so nothing is lost.
   */
  private static standIn(opts: {
    hits: IChangelogRecord[];
    includeFolded?: boolean;
    datedOnly?: boolean;
  }): IChangelogRecord[] {
    if (opts.datedOnly === true) {
      return opts.hits.filter((entry) => {
        return (
          entry.layout !== ChangelogLayouts.FOLDER &&
          (opts.includeFolded === true || entry.foldedInto === undefined)
        );
      });
    }

    if (opts.includeFolded === true) {
      return opts.hits;
    }

    const folders = new Set(
      opts.hits
        .filter((entry) => {
          return entry.layout === ChangelogLayouts.FOLDER;
        })
        .map((entry) => {
          return entry.version;
        }),
    );

    return opts.hits.filter((entry) => {
      return entry.foldedInto === undefined || !folders.has(entry.foldedInto);
    });
  }

  /**
   * The same window keyed by commit position instead of date, for two releases of one day: a date
   * window between them is empty, and their commit order is the only thing that separates them.
   * An entry with no recorded position falls back to its date against the bounds' dates.
   */
  entriesBetweenOrders(opts: {
    package?: string;
    fromOrder: number;
    toOrder: number;
    fromDate: string;
    toDate: string;
    includeFolded?: boolean;
    datedOnly?: boolean;
  }): IChangelogRecord[] {
    const wanted =
      opts.package === undefined ? undefined : this.packageOf({ package: opts.package });

    return ReleaseStore.standIn({
      includeFolded: opts.includeFolded,
      datedOnly: opts.datedOnly,
      hits: this.changelogs.filter((entry) => {
        const inside =
          entry.order === undefined
            ? entry.date > opts.fromDate && entry.date <= opts.toDate
            : entry.order > opts.fromOrder && entry.order <= opts.toOrder;

        if (!inside) {
          return false;
        }

        return wanted === undefined || entry.packages.includes(wanted);
      }),
    });
  }

  /** The source's version folders over time, or `undefined` when it keeps none. */
  folderHistoryOf(): IFolderHistory | undefined {
    return this.history;
  }

  /** The npm names of the source project's own packages; never read from the table, which a pair of files carries. */
  codemodPackagesOf(): string[] {
    return this.codemodPackages;
  }

  /** The source project's codemod runner words, or `undefined` for the default. */
  codemodCommandOf(): string[] | undefined {
    return this.codemod;
  }

  /** The address of the source project's wiki, or `undefined` when it names none. */
  siteURLOf(): string | undefined {
    return this.siteUrl;
  }

  /** The recorded commit position of one release, or `undefined` when the table carries none. */
  releaseOrderOf(opts: { package: string; version: string }): number | undefined {
    return this.recordsOf(opts).find((record) => {
      return record.version === opts.version;
    })?.order;
  }

  private recordsOf(opts: { package: string }): IReleaseRecord[] {
    return this.releases.get(this.packageOf({ package: opts.package })) ?? [];
  }
}
