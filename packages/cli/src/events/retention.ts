import { EventConstants, EventSizeUnits, EventStoreConstants, FlowStates } from './common/index.ts';
import type { IEventLimits, IEventSettings } from './common/index.ts';
import { EventStore } from './store.ts';
import type { IRetentionRow } from './store.ts';

/** What a retention run would remove, or removed. */
export interface IRetentionPlan {
  /** The positions of the rows that go, oldest first. */
  seqs: number[];
  /** Their payload in bytes. */
  bytes: number;
  /** Why the first of them goes: `older than 30 days`, `over the size limit`; empty with nothing to remove. */
  reason: string;
  /** What the file holds now, in bytes (pages in use). */
  liveBytes: number;
  /** The live size is past twice the limit: the oldest rows go until it is under the limit. */
  isCapped: boolean;
}

/** How much of the event log is kept: rows go by age and by size, oldest first, a few rows of the present state never. */
export class EventRetention {
  /** `50MB`, `1.5 GB`, `200mb` as bytes; `undefined` when the text is not a number with KB, MB or GB. */
  static parseSize(opts: { text: string }): number | undefined {
    const found = EventSizeUnits.PATTERN.exec(opts.text.trim());

    return found === null
      ? undefined
      : Math.floor(Number(found[1]) * (EventSizeUnits.BYTES[found[2].toUpperCase()] ?? 0));
  }

  /** The limits of a project: what the manifest sets, and the defaults for what it does not. */
  static limitsOf(opts: { settings: IEventSettings }): IEventLimits {
    const { settings } = opts;

    return {
      maxBytes:
        EventRetention.parseSize({ text: settings.maxSize ?? EventConstants.DEFAULT_MAX_SIZE }) ??
        0,
      maxAgeDays: settings.maxAgeDays ?? EventConstants.DEFAULT_MAX_AGE_DAYS,
    };
  }

  /** Whether the project keeps its log within limits: the log is on, or it set a limit itself. */
  static isActive(opts: { settings: IEventSettings }): boolean {
    const { settings } = opts;

    return settings.log || settings.maxSize !== undefined || settings.maxAgeDays !== undefined;
  }

  /**
   * What goes from the database of `root`. First every row older than `maxAgeDays`; then, while what the file holds is
   * over `maxBytes`, the oldest rows. Never in the list: a `flow-alias` row, the newest `queue` row and the newest `flow`
   * row of each flow that is not done or dropped. Read-only; a project with no database has nothing to remove.
   */
  static plan(opts: { root: string; limits: IEventLimits; now: number }): IRetentionPlan {
    using store = EventStore.openRead(opts);

    return store === undefined
      ? { seqs: [], bytes: 0, reason: '', liveBytes: 0, isCapped: false }
      : EventRetention.choose({ rows: store.retentionRows(), live: store.liveBytes(), ...opts });
  }

  /**
   * Removes what `plan` lists, in chunks that each hold the write lock for a few milliseconds (at most
   * `RETENTION_CHUNK_ROWS` rows and about `RETENTION_CHUNK_BYTES` bytes), then gives the pages back. Returns what went.
   * `meta('retention_cap_active')` holds the moment the live size crossed twice the limit, until it is back under the limit.
   */
  static run(opts: { root: string; limits: IEventLimits; now: number }): {
    rows: number;
    bytes: number;
  } {
    if (!EventStore.exists(opts)) {
      return { rows: 0, bytes: 0 };
    }

    using store = EventStore.open({ root: opts.root });

    const plan = EventRetention.choose({
      rows: store.retentionRows(),
      live: store.liveBytes(),
      ...opts,
    });
    const sizes = new Map(store.retentionRows().map((row) => [row.seq, row.bytes]));
    const cap = EventStoreConstants.RETENTION_CAP_KEY;

    if (plan.isCapped && store.metaRead({ key: cap }) === undefined) {
      store.metaWrite({ key: cap, value: String(opts.now) });
    }

    let rows = 0;
    let bytes = 0;

    for (const chunk of EventRetention.chunks({ seqs: plan.seqs, sizes })) {
      rows += store.deleteRows({ seqs: chunk });
      bytes += chunk.reduce((total, seq) => total + (sizes.get(seq) ?? 0), 0);
    }

    if (rows > 0) {
      store.shrink();
    }

    if (store.liveBytes() <= opts.limits.maxBytes) {
      store.metaWrite({ key: cap, value: undefined });
    }

    return { rows, bytes };
  }

  private static choose(opts: {
    rows: IRetentionRow[];
    live: number;
    limits: IEventLimits;
    now: number;
  }): IRetentionPlan {
    const { rows, limits } = opts;
    const kept = EventRetention.exempt({ rows });
    const cutoff = new Date(opts.now - limits.maxAgeDays * EventConstants.DAY_MS).toISOString();
    const seqs: number[] = [];
    let live = opts.live;
    let bytes = 0;
    let reason = '';

    for (const row of rows) {
      if (kept.has(row.seq)) {
        continue;
      }

      const isOld = row.ts < cutoff;

      if (!isOld && live <= limits.maxBytes) {
        continue;
      }

      reason =
        reason === ''
          ? isOld
            ? `older than ${limits.maxAgeDays} days`
            : 'over the size limit'
          : reason;
      seqs.push(row.seq);
      live -= row.bytes;
      bytes += row.bytes;
    }

    return {
      seqs,
      bytes,
      reason,
      liveBytes: opts.live,
      isCapped: opts.live > 2 * limits.maxBytes,
    };
  }

  private static exempt(opts: { rows: IRetentionRow[] }): Set<number> {
    const kept = new Set<number>();
    const newest = new Map<string, number>();
    const state = new Map<string, string | null>();
    let queue: number | undefined;

    for (const row of opts.rows) {
      if (row.type === EventStoreConstants.ALIAS_EVENT) {
        kept.add(row.seq);
      } else if (row.type === EventStoreConstants.QUEUE_EVENT) {
        queue = row.seq;
      } else if (row.type === EventStoreConstants.FLOW_EVENT && row.flowId !== null) {
        newest.set(row.flowId, row.seq);
        state.set(row.flowId, row.state ?? state.get(row.flowId) ?? null);
      }
    }

    if (queue !== undefined) {
      kept.add(queue);
    }

    for (const [flowId, seq] of newest) {
      const stated = state.get(flowId);

      if (stated !== FlowStates.DONE && stated !== FlowStates.DROPPED) {
        kept.add(seq);
      }
    }

    return kept;
  }

  private static chunks(opts: { seqs: number[]; sizes: Map<number, number> }): number[][] {
    const chunks: number[][] = [];
    let current: number[] = [];
    let bytes = 0;

    for (const seq of opts.seqs) {
      current.push(seq);
      bytes += opts.sizes.get(seq) ?? 0;

      if (
        current.length >= EventStoreConstants.RETENTION_CHUNK_ROWS ||
        bytes >= EventStoreConstants.RETENTION_CHUNK_BYTES
      ) {
        chunks.push(current);
        current = [];
        bytes = 0;
      }
    }

    return current.length === 0 ? chunks : [...chunks, current];
  }
}
