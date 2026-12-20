import { BaseHelper } from '#src/common/helper';
import { PackageMap } from '#src/common/package-map';
import type { IPackageMapEntry } from '#src/common/package-map';
import { TextValue } from '#src/common/text';
import type { ISymbolRecord } from './common/index.ts';

const DEFAULT_SUGGESTION_LIMIT = 5;

const MAX_SUGGESTION_DISTANCE = 2;

/**
 * Levenshtein distance over two rows, abandoned once every cell of a row exceeds `max` - a typo
 * is compared against every known name, so the common case must stop early, not finish.
 */
const distanceWithin = (opts: { left: string; right: string; max: number }): number => {
  const { left, right, max } = opts;

  if (Math.abs(left.length - right.length) > max) {
    return max + 1;
  }

  let previous = Array.from({ length: right.length + 1 }, (_, index) => {
    return index;
  });

  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    let best = row;

    for (let column = 1; column <= right.length; column += 1) {
      const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1);
      const cell = Math.min(substitution, previous[column] + 1, current[column - 1] + 1);

      current.push(cell);
      best = Math.min(best, cell);
    }

    if (best > max) {
      return max + 1;
    }

    previous = current;
  }

  return previous[right.length];
};

/** Keeps the first occurrence of every value, in order - the buckets below overlap by design. */
const dedupe = (values: string[]): string[] => {
  return [...new Set(values)];
};

/**
 * The generated symbol table in memory: exact lookup by name, and a suggestion list for a name
 * that is not in it. One instance per source of a server. A store built with a `fingerprint` reads its table again
 * when the fingerprint moves (a repository's built declarations, a remote source's installed packages); one built
 * without keeps what it loaded.
 */
export class SymbolStore extends BaseHelper {
  private readonly byExactName = new Map<string, ISymbolRecord[]>();
  private readonly namesByLowerCase = new Map<string, string[]>();

  private packageMap: IPackageMapEntry[];
  /** Every load error already logged: an unbuilt package fails each reload the same way. */
  private readonly loggedErrors = new Set<string>();
  private readonly loader?: () => Promise<{
    symbols: ISymbolRecord[];
    packageMap: IPackageMapEntry[];
  }>;

  /** The load in flight: questions that arrive while it runs wait for it instead of reading the declarations again. */
  private loading: Promise<void> | undefined;

  /** What the loaded symbols were read from; when it moves, they are read again. */
  private readonly fingerprint?: () => string;
  private loadedFingerprint?: string;
  /** What the `symbol` tool says when the store holds nothing. */
  readonly emptyReason: string;

  /**
   * `symbols` now, or `load` on the first question - reading declarations takes the compiler, and a
   * server that waited for it at start would start slow. While `load` finds nothing, every question
   * loads again: packages built after the server started are read on the next one.
   */
  constructor(opts: {
    symbols?: ISymbolRecord[];
    packageMap?: IPackageMapEntry[];
    load?: () => Promise<{ symbols: ISymbolRecord[]; packageMap: IPackageMapEntry[] }>;
    /** Read before each question; a new value loads again (D2: repo mode follows the dist). */
    fingerprint?: () => string;
    emptyReason?: string;
  }) {
    super({ scope: SymbolStore.name });

    this.packageMap = opts.packageMap ?? [];
    this.loader = opts.load;
    this.fingerprint = opts.fingerprint;
    this.emptyReason = opts.emptyReason ?? 'no symbol table in this build';
    this.index({ symbols: opts.symbols ?? [] });
  }

  /**
   * Reads the table when it was never read, or when what it was read from moved. Awaited before a question:
   * `isEmpty`, `lookup` and `suggest` answer from memory.
   */
  ready(): Promise<void> {
    this.loading ??= this.ensureLoaded().finally(() => {
      this.loading = undefined;
    });

    return this.loading;
  }

  private async ensureLoaded(): Promise<void> {
    const loader = this.loader;

    if (loader === undefined) {
      return;
    }

    const fingerprint = this.fingerprint?.();

    if (this.byExactName.size > 0 && fingerprint === this.loadedFingerprint) {
      return;
    }

    try {
      const loaded = await loader();

      this.byExactName.clear();
      this.namesByLowerCase.clear();
      this.packageMap = loaded.packageMap;
      this.index({ symbols: loaded.symbols });
      this.loadedFingerprint = fingerprint;
    } catch (error) {
      const message = TextValue.messageOf({ error });

      if (!this.loggedErrors.has(message)) {
        this.loggedErrors.add(message);
        this.logger.for('load').error('could not read the declarations | error: %s', message);
      }
    }
  }

  private index(opts: { symbols: ISymbolRecord[] }): void {
    for (const symbol of opts.symbols) {
      const exact = this.byExactName.get(symbol.name) ?? [];

      exact.push(symbol);
      this.byExactName.set(symbol.name, exact);

      const lower = symbol.name.toLowerCase();
      const names = this.namesByLowerCase.get(lower) ?? [];

      if (!names.includes(symbol.name)) {
        names.push(symbol.name);
        this.namesByLowerCase.set(lower, names);
      }
    }
  }

  /** Whether no table was loaded at all - distinct from a table that simply does not carry a name. */
  isEmpty(): boolean {
    return this.byExactName.size === 0;
  }

  /** Every exact-name match, narrowed by `package` when given; a name can exist in more than one package. */
  lookup(opts: { name: string; package?: string }): ISymbolRecord[] {
    const found = this.byExactName.get(opts.name) ?? [];

    if (opts.package === undefined) {
      return found;
    }

    const packageMap = this.packageMap;
    const wanted = PackageMap.packageOfQuery({ value: opts.package, packageMap });

    return found.filter((record) => {
      return PackageMap.packageOfQuery({ value: record.package, packageMap }) === wanted;
    });
  }

  /** The closest known names to `name`: prefix matches first, then substrings, then near-misses. */
  suggest(opts: { name: string; limit?: number }): string[] {
    const limit = opts.limit ?? DEFAULT_SUGGESTION_LIMIT;
    const wanted = opts.name.toLowerCase();
    const lowerNames = [...this.namesByLowerCase.keys()];

    const prefixed = lowerNames
      .filter((name) => {
        return name.startsWith(wanted);
      })
      .sort((left, right) => {
        return TextValue.compare({ left, right });
      });
    const contained = lowerNames
      .filter((name) => {
        return name.includes(wanted);
      })
      .sort((left, right) => {
        return TextValue.compare({ left, right });
      });
    const near = lowerNames
      .map((name) => {
        return {
          name,
          distance: distanceWithin({ left: wanted, right: name, max: MAX_SUGGESTION_DISTANCE }),
        };
      })
      .filter((entry) => {
        return entry.distance <= MAX_SUGGESTION_DISTANCE;
      })
      .sort((left, right) => {
        return (
          left.distance - right.distance ||
          TextValue.compare({ left: left.name, right: right.name })
        );
      })
      .map((entry) => {
        return entry.name;
      });

    const ordered = dedupe([...prefixed, ...contained, ...near]).flatMap((lower) => {
      return this.namesByLowerCase.get(lower) ?? [];
    });

    return ordered.slice(0, limit);
  }
}
