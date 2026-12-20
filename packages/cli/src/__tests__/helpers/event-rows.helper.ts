import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RecordValue } from '../../common/record.ts';
import { EventConstants, EventStoreConstants } from '../../events/common/index.ts';
import type { IEvent, TEventType } from '../../events/common/index.ts';
import { EventLog } from '../../events/log.ts';
import { EventStore } from '../../events/store.ts';

const DAY = 24 * 60 * 60 * 1000;

/** One row of the event database a test seeds; `ts` is a moment in milliseconds, `pad` adds that many bytes to the line. */
export interface ISeedRow {
  type?: string;
  ts: number;
  flowId?: string;
  /** The new id a `flow-alias` row gives `flowId`. */
  ref?: string;
  state?: string;
  queue?: string[];
  pad?: number;
}

/** Rows in the vulz.db of a test project, for the tests of retention and clean. */
export class EventRows {
  private static counter = 0;

  /** A commit event `ago` days before `now`, its summary `ago-<ago>`. */
  static aged(opts: { ago: number; now: number; type?: TEventType; flowId?: string }): IEvent {
    return EventLog.build({
      type: opts.type ?? 'commit',
      summary: `ago-${opts.ago}`,
      actor: 'a-1',
      source: 'cli',
      ...(opts.flowId === undefined ? {} : { flowId: opts.flowId }),
      ...(opts.type === 'queue' ? { queue: ['F-1'] } : {}),
      now: opts.now - opts.ago * DAY,
    });
  }

  /** Appends one commit row per entry of `agos`, each that many days before `now`. */
  static seed(opts: { root: string; agos: number[]; now: number }): void {
    EventRows.append({
      root: opts.root,
      events: opts.agos.map((ago) => {
        return EventRows.aged({ ago, now: opts.now });
      }),
    });
  }

  static append(opts: { root: string; events: IEvent[] }): void {
    using store = EventStore.open({ root: opts.root });

    store.append({ project: 'ACME', events: opts.events });
  }

  /** Puts rows into `vulz.db` in the given order, so the order is their position, with no limit on the line; returns their ids. */
  static insert(opts: { root: string; rows: ISeedRow[] }): string[] {
    EventStore.open({ root: opts.root }).close();

    const db = new Database(EventStore.fileOf({ root: opts.root }));
    const insert = db.prepare('INSERT INTO event (line) VALUES (?)');
    const ids = opts.rows.map(() => {
      EventRows.counter += 1;

      return `seed-${String(EventRows.counter).padStart(8, '0')}`;
    });

    db.transaction(() => {
      opts.rows.forEach((row, index) => {
        const at = new Date(row.ts).toISOString();

        insert.run(
          JSON.stringify({
            id: ids[index],
            ts: at,
            project: 'ACME',
            actor: 'a',
            type: row.type ?? 'commit',
            summary: 'x',
            ...(row.flowId === undefined ? {} : { flowId: row.flowId }),
            ...(row.ref === undefined ? {} : { ref: row.ref, source: 'cli' }),
            ...(row.state === undefined ? {} : { said: { state: row.state, by: 'a', at } }),
            ...(row.queue === undefined ? {} : { queue: row.queue }),
            ...(row.pad === undefined ? {} : { context: 'x'.repeat(row.pad) }),
          }),
        );
      });
    }).immediate();

    insert.finalize();
    db.close();

    return ids;
  }

  /** Records that a transport (one cursor each) has acknowledged every row up to `seq`: retention never goes past the lowest of these. */
  static acknowledge(opts: { root: string; seq: number; transport?: string }): void {
    EventStore.open({ root: opts.root }).close();

    const db = new Database(EventStore.fileOf({ root: opts.root }));

    db.prepare(
      'INSERT INTO ship_cursor (transport, destination, acked_seq, bound_ms, updated_ms) VALUES (?, ?, ?, 0, 0)',
    ).run(opts.transport ?? 'parent', 'https://x/', opts.seq);
    db.close();
    EventRows.activate({ root: opts.root, name: opts.transport ?? 'parent' });
  }

  /** Makes `name` an http transport that ships on this machine: listed in the manifest and switched on in the profile. */
  static activate(opts: { root: string; name: string }): void {
    const manifestFile = join(opts.root, EventConstants.MANIFEST_FILE);
    const profileFile = join(opts.root, '.agents/local/profile.json');

    mkdirSync(dirname(manifestFile), { recursive: true });
    writeFileSync(
      manifestFile,
      JSON.stringify({
        project: { key: 'ACME' },
        events: {
          log: true,
          transports: [
            ...EventRows.listed({ file: manifestFile }).filter((one) => {
              return one.name !== opts.name;
            }),
            { name: opts.name, type: 'http', use: true, destination: 'https://x/' },
          ],
        },
      }),
    );
    writeFileSync(
      profileFile,
      JSON.stringify({
        board: {
          events: {
            transports: {
              ...EventRows.switched({ file: profileFile }),
              [opts.name]: { type: 'http', use: true },
            },
          },
        },
      }),
    );
  }

  private static listed(opts: { file: string }): { name: string }[] {
    if (!existsSync(opts.file)) {
      return [];
    }

    const manifest: unknown = JSON.parse(readFileSync(opts.file, 'utf8'));
    const events = RecordValue.isRecord(manifest) ? manifest['events'] : undefined;
    const found = RecordValue.isRecord(events) ? events['transports'] : undefined;

    return Array.isArray(found) ? found : [];
  }

  private static switched(opts: { file: string }): Record<string, unknown> {
    if (!existsSync(opts.file)) {
      return {};
    }

    const profile: unknown = JSON.parse(readFileSync(opts.file, 'utf8'));
    const board = RecordValue.isRecord(profile) ? profile['board'] : undefined;
    const events = RecordValue.isRecord(board) ? board['events'] : undefined;
    const found = RecordValue.isRecord(events) ? events['transports'] : undefined;

    return RecordValue.isRecord(found) ? { ...found } : {};
  }

  /** Makes the database file a text file: SQLite cannot open it. */
  static damage(opts: { root: string }): void {
    mkdirSync(dirname(EventStore.fileOf(opts)), { recursive: true });
    writeFileSync(EventStore.fileOf(opts), 'this is not a database, '.repeat(200));
  }

  /** Makes a healthy database with `count` rows whose schema version is past the newest major this vulcan knows. */
  static makeNewer(opts: { root: string; count?: number }): void {
    EventRows.insert({
      root: opts.root,
      rows: Array.from({ length: opts.count ?? 3 }, () => {
        return { ts: Date.now(), pad: 3000 };
      }),
    });

    const db = new Database(EventStore.fileOf(opts));

    db.run(
      `PRAGMA user_version = ${(EventStoreConstants.MAJOR + 1) * EventStoreConstants.MAJOR_STEP}`,
    );
    db.close();
  }

  /** The summaries of the rows that are left, oldest first. */
  static left(opts: { root: string }): string[] {
    return EventStore.readAll({ root: opts.root }).events.map((event) => {
      return event.summary;
    });
  }

  /** The position and id of every row of the database, by position. */
  static stored(opts: { root: string }): { seq: number; id: string }[] {
    const db = new Database(EventStore.fileOf({ root: opts.root }), { readonly: true });
    const rows = db
      .query<{ seq: number; id: string }, []>('SELECT seq, id FROM event ORDER BY seq')
      .all();

    db.close();

    return rows;
  }

  /** The ids of the rows that are left, by position. */
  static ids(opts: { root: string }): string[] {
    return EventRows.stored(opts).map((row) => {
      return row.id;
    });
  }

  /** The ids of the rows at these positions. */
  static idsOfSeqs(opts: { root: string; seqs: number[] }): string[] {
    const wanted = new Set(opts.seqs);

    return EventRows.stored(opts)
      .filter((row) => {
        return wanted.has(row.seq);
      })
      .map((row) => {
        return row.id;
      });
  }
}
