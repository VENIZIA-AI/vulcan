import {
  EventConstants,
  EventSizeUnits,
  EventSources,
  EventStoreConstants,
  EventTypes,
} from './common/index.ts';
import type { IEventLimits, IEventSettings, IKeepRow } from './common/index.ts';
import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { EventStore } from './store.ts';
import { EventSettings } from './settings.ts';
import { EventLog } from './log.ts';
import { ActiveTransports } from '../transports/active.ts';
import type { ITransportSet } from '../transports/active.ts';
import { TransportCursors } from '../transports/cursors.ts';
import { RetentionKeeps } from './retention-keeps.ts';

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

/** The rows that stay whatever the limits, with their payload bytes and those of every row. */
interface IStaying {
  seqs: Set<number>;
  bytes: number;
  total: number;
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
   * Of what the file holds, the part of the rows no retention removes: no size limit counts it, or the limits would be passed
   * for good by what cannot go. 0 with no database or one that cannot be used.
   */
  static keptBytes(opts: { root: string }): number {
    using store = EventRetention.openRead(opts);

    if (store === undefined) {
      return 0;
    }

    const rows = store.retentionRows();
    const staying = EventRetention.stayingOf({ db: store.database(), rows });

    return EventRetention.shareOf({ staying, live: store.liveBytes() });
  }

  /**
   * What goes from the database of `root`. First every row older than `maxAgeDays`; then, while what the file holds,
   * without the rows that stay, is over `maxBytes`, the oldest rows. Never in the list: what `RetentionKeeps` keeps. Read-only;
   * a project with no database has nothing to remove.
   */
  static plan(opts: { root: string; limits: IEventLimits; now: number }): IRetentionPlan {
    using store = EventRetention.openRead(opts);

    if (store === undefined) {
      return { seqs: [], bytes: 0, reason: '', liveBytes: 0, isCapped: false, lost: [] };
    }

    const rows = store.retentionRows();

    return EventRetention.choose({
      rows,
      staying: EventRetention.stayingOf({ db: store.database(), rows }),
      live: store.liveBytes(),
      bound: EventRetention.boundFor({ store, set: ActiveTransports.read({ root: opts.root }) }),
      isCrossing: store.metaRead({ key: EventStoreConstants.RETENTION_CAP_KEY }) !== undefined,
      ...opts,
    });
  }

  /**
   * The lowest position the active transports have acknowledged: the rows past it are kept. When the manifest's list cannot be
   * read, no name can be told gone, so the lowest position of any cursor counts instead.
   */
  private static boundFor(opts: { store: EventStore; set: ITransportSet }): number | undefined {
    const db = opts.store.database();

    return opts.set.isReadable
      ? TransportCursors.boundOf({
          db,
          names: opts.set.active.map((one) => {
            return one.name;
          }),
        })
      : TransportCursors.boundOfAll({ db });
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
    const db = store.database();
    // A list that cannot be read names no one: every cursor row stands for a name that may be running.
    const names = set.isReadable
      ? set.active.map((one) => {
          return one.name;
        })
      : TransportCursors.namesOf({ db });
    const cap = EventStoreConstants.RETENTION_CAP_KEY;
    const crossing = store.metaRead({ key: cap });
    const rows = store.retentionRows();
    const staying = EventRetention.stayingOf({ db, rows });
    const plan = EventRetention.choose({
      rows,
      staying,
      live: store.liveBytes(),
      bound: EventRetention.boundFor({ store, set }),
      isCrossing: crossing !== undefined,
      ...opts,
    });
    const sizes = new Map(
      rows.map((row) => {
        return [row.seq, row.bytes];
      }),
    );
    const lost = new Set(plan.lost);
    // With no name to blame a loss on, nothing unsent is deleted.
    const seqs =
      names.length === 0 && !set.isReadable
        ? plan.seqs.filter((seq) => {
            return !lost.has(seq);
          })
        : plan.seqs;
    const acked = TransportCursors.ackedOf({ db, names });
    const crossedMs = crossing === undefined ? opts.now : Number(crossing);
    const project = EventSettings.keyOf({ root: opts.root });

    if (plan.isCapped && crossing === undefined) {
      store.metaWrite({ key: cap, value: String(opts.now) });
    }

    let removed = 0;
    let bytes = 0;

    const chunks = EventRetention.chunks({ seqs, sizes });

    for (const chunk of chunks) {
      // Only the transports that had not been sent a deleted row lose it.
      const behind = names.flatMap((name) => {
        const missed = chunk.filter((seq) => {
          return lost.has(seq) && seq > (acked.get(name) ?? 0);
        });

        return missed.length === 0 ? [] : [{ name, missed }];
      });

      // The loss record and its note are written in the transaction of the deletes: a clean that is killed never loses silently.
      removed += store.deleteRows({
        seqs: chunk,
        within: () => {
          db.run(
            `INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = CAST(max(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)`,
            [EventStoreConstants.RETENTION_DELETED_KEY, String(Math.max(...chunk))],
          );
          EventRetention.recordLoss({ db, project, set, crossedMs, behind, now: opts.now });
        },
      });
      bytes += chunk.reduce((total, seq) => {
        return total + (sizes.get(seq) ?? 0);
      }, 0);
    }

    if (removed > 0) {
      store.shrink();
    }

    // A list that cannot be read tells no name gone: no cursor is pruned.
    if (set.isReadable) {
      TransportCursors.prune({
        db,
        names: set.names,
        cutoffMs: opts.now - opts.limits.maxAgeDays * EventConstants.DAY_MS,
        staleBeatMs: opts.now - EventStoreConstants.LOCK_STALE_MS,
      });
    }

    const left = store.liveBytes();
    const stays = EventRetention.shareOf({
      staying: { ...staying, total: staying.total - bytes },
      live: left,
    });

    if (left - stays <= opts.limits.maxBytes && store.metaRead({ key: cap }) !== undefined) {
      store.metaWrite({ key: cap, value: undefined });
    }

    return { rows: removed, bytes };
  }

  /**
   * Inside the transaction of a chunk: one `ship_loss` row per crossing and name that was behind the deleted range, and, the first
   * time a name gets one, a `needs-owner` line (stored with its cursor made, so it reaches the name too).
   */
  private static recordLoss(opts: {
    db: Database;
    project: string | undefined;
    set: ITransportSet;
    crossedMs: number;
    behind: { name: string; missed: number[] }[];
    now: number;
  }): void {
    const fresh = opts.behind.filter((one) => {
      return TransportCursors.recordLoss({
        db: opts.db,
        crossedMs: opts.crossedMs,
        transport: one.name,
        fromSeq: Math.min(...one.missed),
        toSeq: Math.max(...one.missed),
        count: one.missed.length,
      });
    });

    if (fresh.length === 0 || opts.project === undefined) {
      return;
    }

    const events = [
      ...TransportCursors.bind({
        db: opts.db,
        set: opts.set,
        source: EventSources.CLI,
        now: opts.now,
      }),
      EventLog.build({
        type: EventTypes.NEEDS_OWNER,
        actor: EventStoreConstants.TRANSPORT_ACTOR,
        source: EventSources.CLI,
        summary: `the event log passed twice its size limit and the oldest rows were deleted before ${fresh
          .map((one) => {
            return one.name;
          })
          .join(
            ', ',
          )} had them: see ship_loss; vulcan event ship <name> --backfill cannot bring deleted rows back`,
        now: opts.now,
      }),
    ];

    const eventLines = EventLog.lineOf({ project: opts.project, events });

    for (const line of eventLines) {
      opts.db
        .query('INSERT INTO event (line) VALUES (?) ON CONFLICT (project, id) DO NOTHING')
        .run(line);
    }
  }

  /** The database to read, or `undefined` when there is none or it cannot be used: `project doctor` reports an unusable file. */
  private static openRead(opts: { root: string }): EventStore | undefined {
    return Fallback.of({
      read: () => {
        return EventStore.openRead(opts);
      },
      orElse: undefined,
    });
  }

  private static openWrite(opts: { root: string }): EventStore | undefined {
    return Fallback.of({
      read: () => {
        return EventStore.exists(opts) ? EventStore.open({ root: opts.root }) : undefined;
      },
      orElse: undefined,
    });
  }

  private static stayingOf(opts: { db: Database; rows: IKeepRow[] }): IStaying {
    const keeps = new RetentionKeeps({ db: opts.db });
    let total = 0;

    for (const row of opts.rows) {
      keeps.see(row);
      total += row.bytes;
    }

    const kept = keeps.rows();

    return {
      seqs: new Set(
        kept.map((row) => {
          return row.seq;
        }),
      ),
      bytes: kept.reduce((sum, row) => {
        return sum + row.bytes;
      }, 0),
      total,
    };
  }

  /** The part of `live` the staying rows hold: a row weighs more in the file than its line, the indexes hold it too. */
  private static shareOf(opts: { staying: IStaying; live: number }): number {
    const { bytes, total } = opts.staying;

    return total === 0 ? 0 : Math.floor((opts.live * bytes) / total);
  }

  private static choose(opts: {
    rows: IKeepRow[];
    staying: IStaying;
    live: number;
    /** The lowest position every active transport has acknowledged: no row past it goes. */
    bound?: number | undefined;
    /** A crossing of twice the limit is still open: it goes on until the log is back under the limit. */
    isCrossing?: boolean;
    limits: IEventLimits;
    now: number;
  }): IRetentionPlan {
    const { rows, staying, limits } = opts;
    // What cannot go counts against no limit: only the rest can be brought under one.
    const loose = opts.live - EventRetention.shareOf({ staying, live: opts.live });
    const cutoff = new Date(opts.now - limits.maxAgeDays * EventConstants.DAY_MS).toISOString();
    const seqs: number[] = [];
    const lost: number[] = [];
    const isCapped =
      loose > 2 * limits.maxBytes || (opts.isCrossing === true && loose > limits.maxBytes);
    // `live` counts pages in use, indexes included: a row takes its line's share of them with it. An estimate, so a run that
    // ends a little over the limit is followed by one that takes the rest.
    const weight = staying.total === 0 ? 1 : opts.live / staying.total;
    let live = loose;
    let bytes = 0;
    let reason = '';

    for (const row of rows) {
      if (staying.seqs.has(row.seq)) {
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
      live -= row.bytes * weight;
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
