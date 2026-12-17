import { Database } from 'bun:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventStore } from '../../events/index.ts';
import { ActiveTransports } from '../../transports/active.ts';
import { ShipStatuses } from '../../transports/constants.ts';
import type { IShipperClock } from '../../transports/shipper.ts';
import type { IShipRow, IShipSender, TShipOutcome } from '../../transports/types.ts';
import { createProject } from './project.helper.ts';

export const KEY = 'ACME';

/** A project that ships to a parent: the tracked entry in the manifest, this machine's path in the profile. */
export const child = (opts: { parent?: string; names?: string[] }): string => {
  const root = createProject({ files: {} });
  const names = opts.names ?? ['up'];

  mkdirSync(join(root, '.agents/local'), { recursive: true });
  writeFileSync(
    join(root, '.agents/local/vulcan.manifest.json'),
    JSON.stringify({
      project: { key: KEY },
      events: {
        log: true,
        transports: names.map((name) => {
          return { name, type: 'parent', use: true, destination: '' };
        }),
      },
    }),
  );
  writeFileSync(
    join(root, '.agents/local/profile.json'),
    JSON.stringify({
      board: {
        events: {
          transports: Object.fromEntries(
            names.map((name) => {
              return [
                name,
                {
                  type: 'parent',
                  use: true,
                  path: opts.parent ?? `/nowhere/${name}/.agents/local/vulz.db`,
                },
              ];
            }),
          ),
        },
      },
    }),
  );

  return root;
};

export const dbOf = (root: string): string => {
  return join(root, '.agents/local/vulz.db');
};

export const write = (opts: { root: string; count: number; project?: string }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({
    project: opts.project ?? KEY,
    events: Array.from({ length: opts.count }, (_, index) => {
      return EventLog.build({
        type: 'flow',
        actor: 'a',
        source: 'cli',
        summary: `event ${index}`,
        flowId: `VULZ-${opts.project ?? KEY}-1`,
        steps: [{ text: 'one', done: false }],
        order: null,
      });
    }),
    transports: ActiveTransports.read({ root: opts.root }),
  });
};

export const all = <T>(opts: { root: string; sql: string }): T[] => {
  const db = new Database(dbOf(opts.root));

  try {
    return db.query<T, []>(opts.sql).all();
  } finally {
    db.close();
  }
};

export const clock = (): IShipperClock & { at: () => number } => {
  let time = Date.now();

  return {
    now: () => {
      return time;
    },
    sleep: async (ms) => {
      time += ms;
    },
    at: () => {
      return time;
    },
  };
};

export const originOf = (root: string): string => {
  return (
    all<{ value: string }>({ root, sql: "SELECT value FROM meta WHERE key = 'origin'" })[0]
      ?.value ?? ''
  );
};

export const sender = (
  answer: (opts: { rows: IShipRow[]; call: number }) => TShipOutcome,
): IShipSender & { calls: IShipRow[][] } => {
  const calls: IShipRow[][] = [];

  return {
    calls,
    send: async (opts) => {
      calls.push(opts.rows);

      return answer({ rows: opts.rows, call: calls.length });
    },
  };
};

export const sent = (rows: IShipRow[]): TShipOutcome => {
  return {
    status: ShipStatuses.SENT,
    ackedSeq: rows.at(-1)?.seq ?? 0,
    dead: [],
  };
};

export const cursor = (root: string) => {
  return all<{ ackedSeq: number; tries: number; lastError: string | null; halted: string | null }>({
    root,
    sql: "SELECT acked_seq AS ackedSeq, tries, last_error AS lastError, halted_fingerprint AS halted FROM ship_cursor WHERE transport = 'up'",
  })[0];
};

export const locks = (root: string): number => {
  return all<{ n: number }>({ root, sql: 'SELECT count(*) AS n FROM shipper_lock' })[0]?.n ?? 0;
};

export const notes = (root: string): string[] => {
  return EventStore.readAll({ root })
    .events.filter((event) => {
      return event.type === 'needs-owner';
    })
    .map((event) => {
      return event.summary;
    });
};
