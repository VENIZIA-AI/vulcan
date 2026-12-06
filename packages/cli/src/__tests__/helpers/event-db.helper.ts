import { Database } from 'bun:sqlite';
import { EventStore } from '../../events/index.ts';

/** One row of the event database a test seeds; `ts` is a moment in milliseconds, `pad` adds that many bytes to the line. */
export interface ISeedRow {
  type?: string;
  ts: number;
  flowId?: string;
  state?: string;
  queue?: string[];
  pad?: number;
}

let counter = 0;

/** Puts rows into `vulz.db` of the project in the given order, so the order is their position; returns their ids. */
export const seedRows = (opts: { root: string; rows: ISeedRow[] }): string[] => {
  EventStore.open({ root: opts.root }).close();

  const db = new Database(EventStore.fileOf({ root: opts.root }));
  const insert = db.prepare('INSERT INTO event (line) VALUES (?)');
  const ids = opts.rows.map(() => {
    counter += 1;

    return `seed-${String(counter).padStart(8, '0')}`;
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
};

/** The position and id of every row of the database, by position. */
export const storedRows = (opts: { root: string }): { seq: number; id: string }[] => {
  const db = new Database(EventStore.fileOf({ root: opts.root }), { readonly: true });
  const rows = db
    .query<{ seq: number; id: string }, []>('SELECT seq, id FROM event ORDER BY seq')
    .all();

  db.close();

  return rows;
};

/** The ids of the rows that are left, by position. */
export const storedIds = (opts: { root: string }): string[] =>
  storedRows(opts).map((row) => row.id);

/** The ids of the rows at these positions. */
export const idsOfSeqs = (opts: { root: string; seqs: number[] }): string[] => {
  const wanted = new Set(opts.seqs);

  return storedRows(opts)
    .filter((row) => wanted.has(row.seq))
    .map((row) => row.id);
};
