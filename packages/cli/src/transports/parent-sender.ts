import { Database } from 'bun:sqlite';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { AliasStore } from '../events/alias-store.ts';
import { EventConstants, EventStoreConstants, EventTypes } from '../events/common/index.ts';
import { FlowAliases } from '../events/flow-aliases.ts';
import { EventLog } from '../events/log.ts';
import { EventStore } from '../events/store.ts';
import { ShipDeadReasons, ShipStatuses, ShipperConstants, TransportLimits } from './constants.ts';
import { ShipperSpawner } from './spawner.ts';
import type { IShipDead, IShipRow, IShipSender, TShipDeadReason, TShipOutcome } from './types.ts';

/** Sends a batch into another project's `vulz.db`: one transaction on that file, which is never created or migrated here. */
export class ParentSender implements IShipSender {
  private lastWakeMs = 0;

  constructor(
    private readonly opts: {
      root: string;
      path: string;
      origin: string;
      now?: () => number;
    },
  ) {}

  async send(opts: { rows: IShipRow[] }): Promise<TShipOutcome> {
    const refused = this.refusal();

    if (refused !== undefined) {
      return refused;
    }

    let parent: Database | undefined;

    try {
      parent = new Database(this.opts.path, { readwrite: true, create: false });
      parent.run(`PRAGMA busy_timeout = ${ShipperConstants.PARENT_BUSY_MS}`);
      // A schema from another project runs no function of its own here, and has no trigger or view: a trigger on its event table
      // would run inside this relay for as long as it likes.
      parent.run('PRAGMA trusted_schema = OFF');

      const version = Object.values(parent.query('PRAGMA user_version').get() ?? {})[0];

      if (!ParentSender.isReadable({ version })) {
        return {
          status: ShipStatuses.RETRY,
          error: 'the parent db is another version',
          notice: `the parent db is another version: run vulcan in the project that owns ${this.opts.path}; the events move on by themselves after that`,
        };
      }

      if (
        (parent
          .query<{ n: number }, []>(
            "SELECT count(*) AS n FROM sqlite_schema WHERE type IN ('trigger', 'view')",
          )
          .get()?.n ?? 0) > 0
      ) {
        return {
          status: ShipStatuses.RETRY,
          error: 'the parent db has a trigger or a view, which vulcan never makes',
        };
      }

      const { inserted, dead } = this.relay({ parent, rows: opts.rows });
      const last = opts.rows.at(-1)?.seq ?? 0;

      const notice = inserted > 0 ? this.wake() : undefined;

      return {
        status: ShipStatuses.SENT,
        ackedSeq: last,
        dead,
        ...(notice === undefined ? {} : { notice, noticeKey: `wake:${this.opts.path}` }),
      };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);

      return {
        status: ShipStatuses.RETRY,
        error: text,
        ...(existsSync(this.opts.path)
          ? {}
          : { notice: `the parent db is not there: ${this.opts.path}` }),
      };
    } finally {
      parent?.close();
    }
  }

  /** The path rules of the contract: the one name, and not this project's own database. */
  private refusal(): TShipOutcome | undefined {
    const { path, root } = this.opts;

    if (basename(path) !== TransportLimits.PARENT_DB) {
      return {
        status: ShipStatuses.RETRY,
        error: `the parent path must end in ${TransportLimits.PARENT_DB}`,
      };
    }

    if (existsSync(path) && !statSync(path).isFile()) {
      return { status: ShipStatuses.RETRY, error: 'the parent path is not a regular file' };
    }

    if (!existsSync(path)) {
      return {
        status: ShipStatuses.RETRY,
        error: 'the parent db is not there',
        notice: `the parent db is not there: ${path}`,
      };
    }

    const own = Fallback.of({
      read: () => realpathSync(EventStore.fileOf({ root })),
      orElse: undefined,
    });

    if (own !== undefined && realpathSync(path) === own) {
      return {
        status: ShipStatuses.RETRY,
        error: "the parent path is this project's own database",
      };
    }

    return undefined;
  }

  /** The same MAJOR and a minor that is not lower than this binary's: a newer minor only adds. */
  private static isReadable(opts: { version: unknown }): boolean {
    if (typeof opts.version !== 'number') {
      return false;
    }

    return (
      Math.floor(opts.version / EventStoreConstants.MAJOR_STEP) === EventStoreConstants.MAJOR &&
      opts.version % EventStoreConstants.MAJOR_STEP >= EventStoreConstants.MIGRATIONS.length
    );
  }

  /** One transaction: lower the relay floor, mark this origin as a child, insert the rows (a repeat of (project, id) is ignored). */
  private relay(opts: { parent: Database; rows: IShipRow[] }): {
    inserted: number;
    dead: IShipDead[];
  } {
    const { parent } = opts;
    const now = (this.opts.now ?? Date.now)();

    return parent
      .transaction(() => {
        const pre =
          parent.query<{ pre: number }, []>('SELECT coalesce(max(seq), 0) AS pre FROM event').get()
            ?.pre ?? 0;

        parent
          .prepare(
            `INSERT INTO meta (key, value) VALUES ('relay_floor', ?)
             ON CONFLICT (key) DO UPDATE SET value = min(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))`,
          )
          .run(String(pre));
        parent
          .prepare(
            'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          )
          .run(`child:${this.opts.origin}`, String(now));

        const insert = parent.prepare(
          'INSERT INTO event (line) VALUES (?) ON CONFLICT (project, id) DO NOTHING',
        );
        const dead: IShipDead[] = [];
        let inserted = 0;

        for (const row of opts.rows) {
          const reason = ParentSender.refusalOf({ parent, line: row.line });

          if (reason === undefined) {
            inserted += insert.run(row.line).changes;
          } else {
            dead.push({ row, reason });
          }
        }

        return { inserted, dead };
      })
      .immediate();
  }

  /**
   * Why a relayed alias line is not taken: it would make the ids go round, or it renumbers a numbered flow of a project the
   * parent numbers itself. A temporary id is the child's alone, so its alias is taken.
   */
  private static refusalOf(opts: { parent: Database; line: string }): TShipDeadReason | undefined {
    const event = EventLog.parse({ line: opts.line });

    if (event?.type !== EventTypes.ALIAS) {
      return undefined;
    }

    const { flowId, ref, project } = event;

    if (flowId === undefined || ref === undefined || project === undefined) {
      return ShipDeadReasons.BAD_EVENT;
    }

    const isOwn = opts.parent.query('SELECT 1 FROM project WHERE key = ?').get(project) !== null;

    if (isOwn && EventConstants.FLOW_NUMBERED.test(flowId)) {
      return ShipDeadReasons.SCOPE;
    }

    const known = AliasStore.lines({ db: opts.parent, project });

    return FlowAliases.closesCycle({ events: known, from: flowId, to: ref })
      ? ShipDeadReasons.BAD_EVENT
      : undefined;
  }

  /**
   * Wakes the parent's own shippers, at most once in a while: the child cannot read the parent's config. The parent's root is
   * derived from a path that ends in `.agents/local/vulz.db`; any other path is stored into but not woken, and the note says so.
   */
  private wake(): string | undefined {
    const now = (this.opts.now ?? Date.now)();
    const tail = `${sep}.agents${sep}local${sep}${TransportLimits.PARENT_DB}`;

    if (!this.opts.path.endsWith(tail)) {
      return `the parent path does not end in ${tail}: events are stored there, but its shippers are not woken`;
    }

    if (now - this.lastWakeMs < ShipperConstants.WAKE_EVERY_MS) {
      return undefined;
    }

    this.lastWakeMs = now;

    const root = dirname(dirname(dirname(this.opts.path)));

    return ShipperSpawner.start({ root, args: ['--wake'], isForeign: true })
      ? undefined
      : `events are stored in the parent, but its shippers are not woken: ${root} has no vulcan manifest, or no node_modules/.bin/vulcan of its own inside it. Run \`vulcan project sync\` there`;
  }
}
