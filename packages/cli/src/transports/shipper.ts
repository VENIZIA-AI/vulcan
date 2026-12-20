import type { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { ExitCodes } from '../common/index.ts';
import { EventSources, EventStoreConstants, EventTypes } from '../events/common/index.ts';
import { EventLog } from '../events/log.ts';
import { EventSettings } from '../events/settings.ts';
import { EventStore } from '../events/store.ts';
import { ActiveTransports } from './active.ts';
import type { IActiveTransport } from './active.ts';
import { ShipperConstants, ShipStatuses, ShipWriteResults, TransportLimits } from './constants.ts';
import { HaltFingerprint } from './fingerprint.ts';
import { ShipperLock } from './lock.ts';
import { ShipOutbox } from './outbox.ts';
import type { IShipRow, IShipSender, TShipOutcome, TShipWriteResult } from './types.ts';

/** The clock and the wait of a shipper: a test replaces them. */
export interface IShipperClock {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

/** What a shipper does for one transport name: hold its lock, send what is past its cursor, and leave when idle. */
export class Shipper {
  static readonly CLOCK: IShipperClock = {
    now: () => {
      return Date.now();
    },
    sleep: (ms) => {
      return Bun.sleep(ms);
    },
  };

  /**
   * Runs until it has been idle for the idle limit, its name stops being active or its destination changes, the lock is taken by
   * another, or the destination halts it. Exit 0: idle or no longer needed; 1: halted, or another shipper holds the lock.
   */
  static async run(opts: {
    root: string;
    name: string;
    sender: IShipSender;
    fingerprint?: string;
    batch?: { events: number; bytes: number };
    clock?: IShipperClock;
    /** Run when rows wait, before the ones to send are read: it may change how they go out. */
    beforeSend?: () => Promise<void>;
    /** While true, nothing is sent; asked for `HOLD_CAP_MS` at most, then the rows go. */
    isHeld?: (asked: { store: EventStore }) => boolean;
    /** Run after each batch the destination took. */
    afterSent?: () => Promise<void>;
  }): Promise<number> {
    const clock = opts.clock ?? Shipper.CLOCK;
    const entry = Shipper.entryOf({ root: opts.root, name: opts.name });

    if (entry === undefined) {
      return ExitCodes.OK;
    }

    using store = EventStore.open({ root: opts.root });

    const db = store.database();
    const owner = randomBytes(8).toString('hex');

    if (!ShipperLock.take({ db, name: opts.name, owner, now: clock.now() })) {
      return ExitCodes.FAILURE;
    }

    // Whatever ends this run, a throw too, the lock goes with it: it is dropped only while it is this one's.
    using _lock = {
      [Symbol.dispose]: () => {
        return ShipperLock.drop({ db, name: opts.name, owner });
      },
    };

    const full = opts.batch ?? {
      events: TransportLimits.BATCH_EVENTS,
      bytes: TransportLimits.BATCH_BYTES,
    };
    let events = full.events;
    let lastBeat = clock.now();
    let idleSince: number | undefined;
    let heldSince: number | undefined;
    let holdMs: number = ShipperConstants.POLL_MS;

    for (;;) {
      const now = clock.now();
      const current = Shipper.entryOf({ root: opts.root, name: opts.name });

      if (current?.destination !== entry.destination) {
        ShipperLock.drop({ db, name: opts.name, owner });

        return ExitCodes.OK;
      }

      if (now - lastBeat >= ShipperConstants.HEARTBEAT_MS) {
        if (!ShipperLock.beat({ db, name: opts.name, owner, now })) {
          return ExitCodes.FAILURE;
        }

        lastBeat = now;
      }

      Shipper.applyBackfill({ db, name: opts.name, owner });

      const cursor = ShipOutbox.cursor({ db, name: opts.name });

      if (cursor === undefined || cursor.destination !== entry.destination) {
        ShipperLock.drop({ db, name: opts.name, owner });

        return ExitCodes.OK;
      }

      // The config or a secret changed since the sender was built: the next hook starts one that reads the new one.
      if (
        opts.fingerprint !== undefined &&
        HaltFingerprint.of({ root: opts.root, db, name: opts.name }) !== opts.fingerprint
      ) {
        ShipperLock.drop({ db, name: opts.name, owner });

        return ExitCodes.OK;
      }

      if (cursor.halted !== null) {
        if (opts.fingerprint === undefined || cursor.halted === opts.fingerprint) {
          ShipperLock.drop({ db, name: opts.name, owner });

          return ExitCodes.FAILURE;
        }

        ShipOutbox.unhalt({ db, name: opts.name, owner, now });

        continue;
      }

      if (cursor.nextTryMs !== null && cursor.nextTryMs > now) {
        await clock.sleep(Math.min(cursor.nextTryMs - now, ShipperConstants.HEARTBEAT_MS));

        continue;
      }

      const next = { db, after: cursor.ackedSeq, events, bytes: full.bytes };
      let rows = ShipOutbox.rows(next);

      if (rows.length === 0) {
        idleSince ??= now;

        const isIdle = now - idleSince >= ShipperConstants.IDLE_MS;

        if (isIdle && ShipperLock.release({ db, name: opts.name, owner })) {
          return ExitCodes.OK;
        }

        if (isIdle) {
          idleSince = now;
        }

        await clock.sleep(ShipperConstants.POLL_MS);

        continue;
      }

      idleSince = undefined;

      if (opts.isHeld?.({ store }) === true) {
        heldSince ??= now;

        if (now - heldSince < ShipperConstants.HOLD_CAP_MS) {
          await clock.sleep(holdMs);
          holdMs = Math.min(holdMs * 2, ShipperConstants.HEARTBEAT_MS);

          continue;
        }
      } else {
        heldSince = undefined;
        holdMs = ShipperConstants.POLL_MS;
      }

      if (opts.beforeSend !== undefined) {
        await Shipper.follow({
          ...opts,
          store,
          owner,
          key: 'before',
          what: 'what comes before a batch',
          run: opts.beforeSend,
        });
        rows = ShipOutbox.rows(next);
      }

      const outcome = await Shipper.send({
        sender: opts.sender,
        rows,
        db,
        name: opts.name,
        owner,
        clock,
      });
      const at = clock.now();
      const base = { db, name: opts.name, owner, destination: entry.destination, now: at };

      if (outcome.status === ShipStatuses.SENT) {
        const result = ShipOutbox.advance({ ...base, seq: outcome.ackedSeq, dead: outcome.dead });

        if (result !== ShipWriteResults.DONE) {
          return Shipper.left({ db, name: opts.name, owner, result });
        }

        Shipper.clearNotice({ db, name: opts.name, owner });

        if (outcome.notice !== undefined) {
          Shipper.noticeOnce({
            root: opts.root,
            store,
            name: opts.name,
            owner,
            text: outcome.notice,
            key: outcome.noticeKey ?? 'notice',
          });
        }

        events = Math.min(full.events, events * 2);
        await Shipper.follow({
          ...opts,
          store,
          owner,
          key: 'after',
          what: 'what follows a batch',
          run: opts.afterSent,
        });
      } else if (outcome.status === ShipStatuses.SPLIT) {
        const only = rows.length === 1 ? rows[0] : undefined;

        if (only === undefined) {
          events = Math.ceil(rows.length / 2);

          continue;
        }

        const code = Shipper.deadLetter({
          ...base,
          root: opts.root,
          store,
          fingerprint: opts.fingerprint,
          only,
          reason: outcome.reason,
          error: outcome.error,
        });

        if (code !== undefined) {
          return code;
        }
      } else if (outcome.status === ShipStatuses.RETRY) {
        if (outcome.notice !== undefined) {
          Shipper.noticeOnce({
            root: opts.root,
            store,
            name: opts.name,
            owner,
            text: outcome.notice,
          });
        }

        const result = ShipOutbox.fail({
          ...base,
          error: outcome.error,
          ...(outcome.retryMs === undefined ? {} : { retryMs: outcome.retryMs }),
        });

        if (result !== ShipWriteResults.DONE) {
          return Shipper.left({ db, name: opts.name, owner, result });
        }
      } else {
        return Shipper.halted({
          ...base,
          root: opts.root,
          store,
          fingerprint: opts.fingerprint,
          error: outcome.error,
        });
      }
    }
  }

  /** A step around a batch does not stop the shipper: its failure is said once, until the step works again. */
  private static async follow(opts: {
    root: string;
    store: EventStore;
    name: string;
    owner: string;
    /** What the notice of this step is kept under. */
    key: string;
    what: string;
    run?: () => Promise<void>;
  }): Promise<void> {
    try {
      await opts.run?.();
      // A later failure is news again.
      ShipperLock.fenced({
        db: opts.store.database(),
        name: opts.name,
        owner: opts.owner,
        run: () => {
          return opts.store.metaWrite({ key: `${opts.key}:${opts.name}`, value: undefined });
        },
      });
    } catch (error) {
      Shipper.noticeOnce({
        ...opts,
        text: `transport ${opts.name} could not finish ${opts.what}: ${String(error)}`,
      });
    }
  }

  /** The send, with the lock kept alive meanwhile: a slow server is not a stalled shipper. */
  private static async send(opts: {
    sender: IShipSender;
    rows: IShipRow[];
    db: Database;
    name: string;
    owner: string;
    clock: IShipperClock;
  }): Promise<TShipOutcome> {
    const { db, name, owner, clock } = opts;
    const pulse = setInterval(() => {
      ShipperLock.beat({ db, name, owner, now: clock.now() });
    }, ShipperConstants.HEARTBEAT_MS);

    try {
      const outcome = await opts.sender.send({ rows: opts.rows });

      return outcome;
    } finally {
      clearInterval(pulse);
    }
  }

  /** A batch of one that the server refused goes to the dead letters; `undefined` while the shipper goes on. */
  private static deadLetter(opts: {
    root: string;
    store: EventStore;
    db: Database;
    name: string;
    owner: string;
    destination: string;
    now: number;
    fingerprint: string | undefined;
    only: IShipRow;
    reason: Extract<TShipOutcome, { status: typeof ShipStatuses.SPLIT }>['reason'];
    error: string;
  }): number | undefined {
    const { db, name, owner } = opts;
    const result = ShipOutbox.advance({
      db,
      name,
      owner,
      destination: opts.destination,
      now: opts.now,
      seq: opts.only.seq,
      dead: [{ row: opts.only, reason: opts.reason }],
    });

    if (result !== ShipWriteResults.DONE) {
      return Shipper.left({ db, name, owner, result });
    }

    const refused = ShipOutbox.countRefused({ db, name, owner });

    // A server or a proxy that refuses everything must not drain the log into the dead letters.
    if (refused < TransportLimits.MAX_REFUSED_IN_A_ROW) {
      return undefined;
    }

    return Shipper.halted({
      root: opts.root,
      store: opts.store,
      db,
      name,
      owner,
      destination: opts.destination,
      now: opts.now,
      fingerprint: opts.fingerprint,
      error: `the server refused ${refused} events one after another (${opts.error}); they are kept as dead letters, and --backfill sends them again`,
    });
  }

  /** Tells the owner, once for each cause, and halts the name. */
  private static halted(opts: {
    root: string;
    store: EventStore;
    db: Database;
    name: string;
    owner: string;
    destination: string;
    now: number;
    fingerprint: string | undefined;
    error: string;
  }): number {
    const { root, db, name } = opts;
    const fingerprint = opts.fingerprint ?? HaltFingerprint.of({ root, db, name });

    Shipper.noticeOnce({
      root,
      store: opts.store,
      name,
      owner: opts.owner,
      // Two environments that see two secrets halt in turn: each cause is said once.
      key: `halt-${fingerprint.slice(0, 16)}`,
      text: `transport ${name} is halted: ${opts.error}. After the fix, run: vulcan event ship ${name} --resume`,
    });
    ShipOutbox.halt({ ...opts, fingerprint });

    return ExitCodes.FAILURE;
  }

  private static entryOf(opts: { root: string; name: string }): IActiveTransport | undefined {
    return ActiveTransports.read({ root: opts.root }).active.find((one) => {
      return one.name === opts.name;
    });
  }

  /** A `--backfill` that was asked while this shipper held the lock: the cursor goes back before the time, once. */
  private static applyBackfill(opts: { db: Database; name: string; owner: string }): void {
    const key = `backfill_request:${opts.name}`;
    const asked = opts.db
      .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
      .get(key);

    if (asked === null) {
      return;
    }

    ShipperLock.fenced({
      db: opts.db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        Shipper.rewind({ db: opts.db, name: opts.name, sinceMs: Number(asked.value) });
        opts.db.prepare('DELETE FROM meta WHERE key = ?').run(key);
      },
    });
  }

  /** Moves the cursor back to just before the first event at or after `sinceMs`; it never moves it forward. */
  static rewind(opts: { db: Database; name: string; sinceMs: number }): void {
    opts.db
      .prepare(
        `UPDATE ship_cursor SET acked_seq = min(acked_seq, coalesce((SELECT min(seq) - 1 FROM event WHERE ts >= ?), acked_seq)),
           tries = 0, next_try_ms = NULL, updated_ms = ? WHERE transport = ?`,
      )
      .run(new Date(opts.sinceMs).toISOString(), opts.sinceMs, opts.name);
  }

  /** What a shipper returns when a fenced write says it is not the owner of the cursor any more: a lost lock is not its to drop, a moved destination is. */
  private static left(opts: {
    db: Database;
    name: string;
    owner: string;
    result: TShipWriteResult;
  }): number {
    if (opts.result === ShipWriteResults.LOST) {
      return ExitCodes.FAILURE;
    }

    // The writer rebound the cursor: the lock goes with this shipper, or a new one waits for it to go stale.
    ShipperLock.drop({ db: opts.db, name: opts.name, owner: opts.owner });

    return ExitCodes.OK;
  }

  /**
   * One `needs-owner` line per trouble: a meta key keeps it to one until a batch goes through again (a key of its own, for good).
   * The meta key and the line are written in one fenced transaction, so a shipper that lost its lock writes nothing.
   */
  private static noticeOnce(opts: {
    root: string;
    store: EventStore;
    name: string;
    owner: string;
    text: string;
    key?: string;
  }): void {
    const db = opts.store.database();
    const key = `${opts.key ?? 'notice'}:${opts.name}`;
    const project = EventSettings.keyOf({ root: opts.root });

    if (project === undefined) {
      return;
    }

    ShipperLock.fenced({
      db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        if (db.query('SELECT 1 FROM meta WHERE key = ?').get(key) !== null) {
          return;
        }

        db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, opts.text.slice(0, 200));

        const needsOwnerLines = EventLog.lineOf({
          project,
          events: [
            EventLog.build({
              type: EventTypes.NEEDS_OWNER,
              actor: EventStoreConstants.TRANSPORT_ACTOR,
              source: EventSources.CLI,
              summary: opts.text,
            }),
          ],
        });

        for (const line of needsOwnerLines) {
          db.prepare(
            'INSERT INTO event (line) VALUES (?) ON CONFLICT (project, id) DO NOTHING',
          ).run(line);
        }
      },
    });
  }

  private static clearNotice(opts: { db: Database; name: string; owner: string }): void {
    ShipperLock.fenced({
      db: opts.db,
      name: opts.name,
      owner: opts.owner,
      run: () => {
        return opts.db
          .prepare('DELETE FROM meta WHERE key IN (?, ?)')
          .run(`notice:${opts.name}`, `refused:${opts.name}`);
      },
    });
  }
}
