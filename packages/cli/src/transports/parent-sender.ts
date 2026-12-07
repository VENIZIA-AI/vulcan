import { Database } from 'bun:sqlite';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { EventStoreConstants } from '../events/common/index.ts';
import { EventStore } from '../events/store.ts';
import { ShipOutcomeKinds, ShipperConstants, TransportLimits } from './constants.ts';
import { ShipperSpawner } from './spawner.ts';
import type { IShipRow, IShipSender, TShipOutcome } from './types.ts';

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

      const version = Object.values(parent.query('PRAGMA user_version').get() ?? {})[0];

      if (!ParentSender.isReadable({ version })) {
        return {
          kind: ShipOutcomeKinds.RETRY,
          error: 'the parent db is another version',
          notice: `the parent db is another version: run vulcan in the project that owns ${this.opts.path}, then ${this.opts.path.length > 0 ? 'its events move on by themselves' : ''}`,
        };
      }

      const inserted = this.relay({ parent, rows: opts.rows });
      const last = opts.rows.at(-1)?.seq ?? 0;

      if (inserted > 0) {
        this.wake();
      }

      return { kind: ShipOutcomeKinds.SENT, ackedSeq: last, dead: [] };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);

      return {
        kind: ShipOutcomeKinds.RETRY,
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
        kind: ShipOutcomeKinds.RETRY,
        error: `the parent path must end in ${TransportLimits.PARENT_DB}`,
      };
    }

    if (!existsSync(path)) {
      return {
        kind: ShipOutcomeKinds.RETRY,
        error: 'the parent db is not there',
        notice: `the parent db is not there: ${path}`,
      };
    }

    if (realpathSync(path) === realpathSync(EventStore.fileOf({ root }))) {
      return {
        kind: ShipOutcomeKinds.RETRY,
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
  private relay(opts: { parent: Database; rows: IShipRow[] }): number {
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
        let inserted = 0;

        for (const row of opts.rows) {
          inserted += insert.run(row.line).changes;
        }

        return inserted;
      })
      .immediate();
  }

  /** Wakes the parent's own shippers, at most once in a while: the child cannot read the parent's config. */
  private wake(): void {
    const now = (this.opts.now ?? Date.now)();

    if (now - this.lastWakeMs < ShipperConstants.WAKE_EVERY_MS) {
      return;
    }

    this.lastWakeMs = now;
    ShipperSpawner.start({
      root: dirname(dirname(dirname(this.opts.path))),
      args: ['--wake'],
    });
  }
}
