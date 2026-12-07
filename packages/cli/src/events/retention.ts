import {
  EventConstants,
  EventSizeUnits,
  EventStoreConstants,
  EventTypes,
  FlowStates,
} from './common/index.ts';
import type { IEventLimits, IEventSettings } from './common/index.ts';
import { Fallback } from '../common/fallback.ts';
import { EventStore } from './store.ts';
import { EventSettings } from './settings.ts';
import { EventLog } from './log.ts';
import { ActiveTransports } from '../transports/active.ts';
import { TransportCursors } from '../transports/cursors.ts';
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
  /** Of `seqs`, the ones past what an active transport has acknowledged: only the hard cap removes these. */
  lost: number[];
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

  /** Whether the database of `root` can be opened; a project with none counts as usable. */
  static isUsable(opts: { root: string }): boolean {
    return !EventStore.exists(opts) || EventRetention.openRead(opts) !== undefined;
  }

  /** What the database of `root` holds now, in bytes (pages in use); 0 with no database or one that cannot be used. */
  static liveBytes(opts: { root: string }): number {
    using store = EventRetention.openRead(opts);

    return store?.liveBytes() ?? 0;
  }

  /**
   * What goes from the database of `root`. First every row older than `maxAgeDays`; then, while what the file holds is
   * over `maxBytes`, the oldest rows. Never in the list: a `flow-alias` row, the newest `queue` row and the newest `flow`
   * row of each flow that is not done or dropped. Read-only; a project with no database has nothing to remove.
   */
  static plan(opts: { root: string; limits: IEventLimits; now: number }): IRetentionPlan {
    using store = EventRetention.openRead(opts);

    return store === undefined
      ? { seqs: [], bytes: 0, reason: '', liveBytes: 0, isCapped: false, lost: [] }
      : EventRetention.choose({
          rows: store.retentionRows(),
          live: store.liveBytes(),
          bound: TransportCursors.boundOf({
            db: store.database(),
            names: EventRetention.namesOf(opts),
          }),
          ...opts,
        });
  }

  /** The transports that are active on this machine: the rows past what they have acknowledged are kept. */
  private static namesOf(opts: { root: string }): string[] {
    return ActiveTransports.read({ root: opts.root }).active.map((one) => one.name);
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
    using store = EventRetention.openWrite(opts);

    if (store === undefined) {
      return { rows: 0, bytes: 0 };
    }

    const set = ActiveTransports.read({ root: opts.root });
    const names = set.active.map((one) => one.name);
    const rows = store.retentionRows();
    const plan = EventRetention.choose({
      rows,
      live: store.liveBytes(),
      bound: TransportCursors.boundOf({ db: store.database(), names }),
      ...opts,
    });
    const sizes = new Map(rows.map((row) => [row.seq, row.bytes]));
    const lost = new Set(plan.lost);
    const acked = TransportCursors.ackedOf({ db: store.database(), names });
    const cap = EventStoreConstants.RETENTION_CAP_KEY;
    const crossing = store.metaRead({ key: cap });
    const crossedMs = crossing === undefined ? opts.now : Number(crossing);

    if (plan.isCapped && crossing === undefined) {
      store.metaWrite({ key: cap, value: String(opts.now) });
    }

    let removed = 0;
    let bytes = 0;
    const behind = new Set<string>();

    for (const chunk of EventRetention.chunks({ seqs: plan.seqs, sizes })) {
      removed += store.deleteRows({ seqs: chunk });
      bytes += chunk.reduce((total, seq) => total + (sizes.get(seq) ?? 0), 0);

      // Only the transports that had not been sent a deleted row lose it: one record per crossing and name.
      for (const name of names) {
        const missed = chunk.filter((seq) => lost.has(seq) && seq > (acked.get(name) ?? 0));

        if (missed.length > 0) {
          behind.add(name);
          TransportCursors.recordLoss({
            db: store.database(),
            crossedMs,
            transport: name,
            fromSeq: Math.min(...missed),
            toSeq: Math.max(...missed),
            count: missed.length,
          });
        }
      }
    }

    if (behind.size > 0 && crossing === undefined) {
      EventRetention.announceLoss({ root: opts.root, store, names: [...behind] });
    }

    if (removed > 0) {
      store.shrink();
    }

    TransportCursors.prune({
      db: store.database(),
      names: set.names,
      cutoffMs: opts.now - opts.limits.maxAgeDays * EventConstants.DAY_MS,
      staleBeatMs: opts.now - EventStoreConstants.LOCK_STALE_MS,
    });

    if (store.liveBytes() <= opts.limits.maxBytes && store.metaRead({ key: cap }) !== undefined) {
      store.metaWrite({ key: cap, value: undefined });
    }

    return { rows: removed, bytes };
  }

  /** One `needs-owner` line when the hard cap deleted rows that some transport had not been sent; `--backfill` cannot bring them back. */
  private static announceLoss(opts: { root: string; store: EventStore; names: string[] }): void {
    const project = EventSettings.keyOf({ root: opts.root });

    if (project === undefined) {
      return;
    }

    opts.store.append({
      project,
      events: [
        EventLog.build({
          type: EventTypes.NEEDS_OWNER,
          actor: EventStoreConstants.TRANSPORT_ACTOR,
          source: 'cli',
          summary: `the event log passed twice its size limit and the oldest rows were deleted before ${opts.names.join(', ')} had them: see ship_loss; vulcan event ship <name> --backfill cannot bring deleted rows back`,
        }),
      ],
    });
  }

  /** The database to read, or `undefined` when there is none or it cannot be used: `project doctor` reports an unusable file. */
  private static openRead(opts: { root: string }): EventStore | undefined {
    return Fallback.of({ read: () => EventStore.openRead(opts), orElse: undefined });
  }

  private static openWrite(opts: { root: string }): EventStore | undefined {
    return Fallback.of({
      read: () => (EventStore.exists(opts) ? EventStore.open({ root: opts.root }) : undefined),
      orElse: undefined,
    });
  }

  private static choose(opts: {
    rows: IRetentionRow[];
    live: number;
    /** The lowest position every active transport has acknowledged: no row past it goes. */
    bound?: number | undefined;
    limits: IEventLimits;
    now: number;
  }): IRetentionPlan {
    const { rows, limits } = opts;
    const kept = EventRetention.exempt({ rows });
    const cutoff = new Date(opts.now - limits.maxAgeDays * EventConstants.DAY_MS).toISOString();
    const seqs: number[] = [];
    const lost: number[] = [];
    const isCapped = opts.live > 2 * limits.maxBytes;
    // `live` counts pages in use, indexes included, while a row subtracts only its payload: a size cut may remove a little more than
    // needed to get under the limit, never less.
    let live = opts.live;
    let bytes = 0;
    let reason = '';

    for (const row of rows) {
      if (kept.has(row.seq)) {
        continue;
      }

      // Past what an active transport has acknowledged a row goes only by the hard cap, until the log is back under the limit.
      const isUnsent = opts.bound !== undefined && row.seq > opts.bound;

      if (isUnsent && !(isCapped && live > limits.maxBytes)) {
        continue;
      }

      const isOld = row.ts < cutoff;

      if (!isUnsent && !isOld && live <= limits.maxBytes) {
        continue;
      }

      if (isUnsent) {
        lost.push(row.seq);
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
      isCapped,
      lost,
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
      } else if (row.type === EventTypes.QUEUE) {
        queue = row.seq;
      } else if (row.type === EventTypes.FLOW && row.flowId !== null) {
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
