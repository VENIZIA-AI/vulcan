import type { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  AliasOutcomes,
  EventConstants,
  EventSources,
  EventStoreConstants,
  EventTypes,
} from './common/index.ts';
import type { IEvent, TAliasOutcome } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';
import { EventLog } from './log.ts';
import { EventStoreError } from './store-error.ts';

/** The rows of temporary flow ids and of aliases in `vulz.db`; `EventStore` is what callers use. */
export class AliasStore {
  /** `events`, read from `from` on, under the ids their flows have now. */
  static inWindow(opts: {
    db: Database;
    events: IEvent[];
    from: string;
    project?: string;
  }): IEvent[] {
    const named = AliasStore.lines(opts);

    if (named.length === 0) {
      return opts.events;
    }

    // An alias older than the window still says what the ids inside it mean, so it comes along.
    const older = named.filter((line) => {
      return line.ts < opts.from;
    });

    return FlowAliases.apply({
      events: [...older, ...opts.events],
      aliases: FlowAliases.of({ events: named }),
    });
  }

  /** Stored lines under the ids their flows have now; a line the reader cannot parse stays as it is. */
  static rewritten(opts: { db: Database; lines: string[] }): string[] {
    const aliases = FlowAliases.of({ events: AliasStore.lines({ db: opts.db }) });

    if (aliases.size === 0) {
      return opts.lines;
    }

    return opts.lines.map((line) => {
      const event = EventLog.parse({ line });

      if (event === undefined) {
        return line;
      }

      const [one] = FlowAliases.apply({ events: [event], aliases });

      return one === event ? line : JSON.stringify(one);
    });
  }

  /** The alias lines, oldest first, found by the index of their type: one query however long the log is. */
  static lines(opts: { db: Database; project?: string }): IEvent[] {
    // The type is written into the text: a bound value would not let the partial index be used. `+ts` for the same reason: a
    // plain `ts` makes SQLite walk the whole index of times to avoid a sort.
    return opts.db
      .query<{ line: string }, []>(
        "SELECT line FROM event WHERE type = 'flow-alias' ORDER BY +ts, seq",
      )
      .all()
      .flatMap(({ line }) => {
        return EventLog.parse({ line }) ?? [];
      })
      .filter((event) => {
        return opts.project === undefined || event.project === opts.project;
      });
  }

  /** A temporary id, `VULZ-<key>-T<8 of A-Z2-7>`, not yet written anywhere. */
  static tempId(opts: { project: string }): string {
    // 32 characters, so the low five bits of a random byte pick one without a bias.
    const letters = [...crypto.getRandomValues(new Uint8Array(8))]
      .map((byte) => {
        return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[byte & 31];
      })
      .join('');

    return `${EventConstants.FLOW_PREFIX}-${opts.project}-T${letters}`;
  }

  /** A flow with no number yet, for a project whose numbers a server gives, while it does not answer. */
  static temp(opts: { db: Database; project: string; id?: string }): string {
    const now = new Date().toISOString();
    const id = opts.id ?? AliasStore.tempId(opts);

    opts.db
      .transaction(() => {
        opts.db
          .query(
            'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
          )
          .run(opts.project, opts.project, now);
        opts.db
          .query('INSERT INTO flow (id, project, num, is_temp, created) VALUES (?, ?, NULL, 1, ?)')
          .run(id, opts.project, now);
      })
      .immediate();

    return id;
  }

  /**
   * Gives the flow `from` the numbered id `to`: the flow row, the counter, the alias and its line, in one immediate transaction at
   * `synchronous = FULL`. `'known'` when that was done before; `'taken'` when `to` is already another flow here (nothing changes).
   */
  static alias(opts: {
    db: Database;
    project: string;
    from: string;
    to: string;
    /** The url that gave `to`, when this machine asked it. */
    server?: string;
    /** Writes the `flow-alias` line, inside the transaction. */
    append: (event: IEvent) => void;
  }): TAliasOutcome {
    const { project, from, to } = opts;

    if (!FlowAliases.isPair({ from, to, project })) {
      throw EventStoreError.of({ message: `not an alias of ${project}: ${from} to ${to}` });
    }

    const number = Number(to.slice(to.lastIndexOf('-') + 1));
    const now = new Date().toISOString();

    opts.db.run('PRAGMA synchronous = FULL');

    try {
      return opts.db
        .transaction(() => {
          const known = opts.db
            .query<{ flowId: string }, [string]>(
              'SELECT flow_id AS flowId FROM flow_alias WHERE alias = ?',
            )
            .get(from);

          if (known !== null) {
            return known.flowId === to ? AliasOutcomes.KNOWN : AliasOutcomes.TAKEN;
          }

          const claim = AliasStore.claimOf({ db: opts.db, project, number });

          // A claim without a row is a number an older release gave out, unless a killed run of this alias left it.
          const isOwn = AliasStore.holderOf({ path: claim }) === from;

          if (
            AliasStore.isUsed({ db: opts.db, project, id: to, number }) ||
            (existsSync(claim) && !isOwn)
          ) {
            return AliasOutcomes.TAKEN;
          }

          AliasStore.add({ db: opts.db, project, id: to, number, now, server: opts.server });
          opts.db.query('UPDATE flow_alias SET flow_id = ? WHERE flow_id = ?').run(to, from);
          opts.db
            .query('INSERT INTO flow_alias (alias, flow_id, created) VALUES (?, ?, ?)')
            .run(from, to, now);
          // A numbered row stays: its number was given out, and the counter is seeded from the rows.
          opts.db.query('DELETE FROM flow WHERE id = ? AND is_temp = 1').run(from);
          opts.append(
            EventLog.build({
              type: EventTypes.ALIAS,
              flowId: from,
              ref: to,
              actor: EventStoreConstants.TRANSPORT_ACTOR,
              source: EventSources.SHIPPER,
              summary: `${from} is ${to}`,
            }),
          );

          if (!isOwn) {
            AliasStore.claimFile({ path: claim, holder: from });
          }

          return AliasOutcomes.DONE;
        })
        .immediate();
    } finally {
      opts.db.run('PRAGMA synchronous = NORMAL');
    }
  }

  /** Writes the flow of a number a server gave; `false` when that number is already a flow here (nothing changes). */
  static take(opts: { db: Database; project: string; id: string; server: string }): boolean {
    const { db, project, id } = opts;
    const number = Number(id.slice(id.lastIndexOf('-') + 1));
    const now = new Date().toISOString();

    db.run('PRAGMA synchronous = FULL');

    try {
      return db
        .transaction(() => {
          const claim = AliasStore.claimOf({ db, project, number });

          if (AliasStore.isUsed({ db, project, id, number }) || existsSync(claim)) {
            return false;
          }

          AliasStore.add({ db, project, id, number, now, server: opts.server });
          AliasStore.claimFile({ path: claim, holder: '' });

          return true;
        })
        .immediate();
    } finally {
      db.run('PRAGMA synchronous = NORMAL');
    }
  }

  /**
   * The numbers the server at `server` does not hold yet: every one it did not give and has not taken, those another server gave too.
   * Never one a flow was moved away from. A number only claimed (by an older release) gets its flow row first, so this writes.
   */
  static toRegister(opts: {
    db: Database;
    project: string;
    server: string;
    claimed: number[];
  }): number[] {
    const { db, project, server } = opts;
    const now = new Date().toISOString();

    return db
      .transaction(() => {
        db.query(
          'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
        ).run(project, project, now);

        const row = db.query(
          'INSERT OR IGNORE INTO flow (id, project, num, is_temp, created) SELECT ?1, ?2, ?3, 0, ?4 WHERE NOT EXISTS (SELECT 1 FROM flow_alias WHERE alias = ?1)',
        );

        const positiveNumbers = opts.claimed.filter((one) => {
          return one > 0;
        });

        for (const number of positiveNumbers) {
          row.run(`${EventConstants.FLOW_PREFIX}-${project}-${number}`, project, number, now);
        }

        return db
          .query<{ num: number }, [string, string]>(
            "SELECT num FROM flow WHERE project = ?1 AND num IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(coalesce(registered_to, '[]')) WHERE value = ?2) AND id NOT IN (SELECT alias FROM flow_alias) ORDER BY num",
          )
          .all(project, server)
          .map((one) => {
            return one.num;
          });
      })
      .immediate();
  }

  /** The numbers that have a flow row: a claim of one of them is accounted for. */
  static numbers(opts: { db: Database; project: string }): Set<number> {
    return new Set(
      opts.db
        .query<{ num: number }, [string]>(
          'SELECT num FROM flow WHERE project = ? AND num IS NOT NULL',
        )
        .all(opts.project)
        .map((one) => {
          return one.num;
        }),
    );
  }

  /** Marks the numbers the server at `server` holds, so they are not sent to it again. */
  static registered(opts: {
    db: Database;
    project: string;
    server: string;
    numbers: number[];
  }): void {
    opts.db
      .query(
        "UPDATE flow SET registered_to = json_insert(coalesce(registered_to, '[]'), '$[#]', ?1) WHERE project = ?2 AND num IN (SELECT value FROM json_each(?3)) AND NOT EXISTS (SELECT 1 FROM json_each(coalesce(registered_to, '[]')) WHERE value = ?1)",
      )
      .run(opts.server, opts.project, JSON.stringify(opts.numbers));
  }

  /** The temporary ids still to be numbered, the oldest first; one that `stick` marked is not among them. */
  static temps(opts: { db: Database; project: string; limit: number }): string[] {
    return opts.db
      .query<{ id: string }, [string, string, number]>(
        'SELECT id FROM flow WHERE project = ? AND is_temp = 1 AND NOT EXISTS (SELECT 1 FROM meta WHERE key = ? || flow.id) ORDER BY rowid LIMIT ?',
      )
      .all(opts.project, EventStoreConstants.STUCK_KEY, opts.limit)
      .map((row) => {
        return row.id;
      });
  }

  /** Marks a temporary id the server gives a number already used here: it would give the same one again, so it is not asked. */
  static stick(opts: { db: Database; temp: string; to: string }): void {
    opts.db
      .query('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
      .run(`${EventStoreConstants.STUCK_KEY}${opts.temp}`, opts.to);
  }

  private static isUsed(opts: {
    db: Database;
    project: string;
    id: string;
    number: number;
  }): boolean {
    return (
      opts.db
        .query<{ one: number }, [string, string, number]>(
          'SELECT 1 AS one FROM flow WHERE id = ?1 OR (project = ?2 AND num = ?3) UNION ALL SELECT 1 FROM event WHERE flow_id = ?1 LIMIT 1',
        )
        .get(opts.id, opts.project, opts.number) !== null
    );
  }

  /** The rows of a flow whose number a server gave. */
  private static add(opts: {
    db: Database;
    project: string;
    id: string;
    number: number;
    now: string;
    server: string | undefined;
  }): void {
    const { db, project, id, number, now } = opts;
    const holders = opts.server === undefined ? null : JSON.stringify([opts.server]);

    db.query(
      'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
    ).run(project, project, now);
    // A counter that is not there yet is left to be seeded with what older releases gave out; the flow row holds this number.
    db.query('UPDATE flow_counter SET next = max(next, ?) WHERE project = ?').run(
      number + 1,
      project,
    );
    db.query(
      "INSERT INTO flow (id, project, num, is_temp, origin, registered_to, created) VALUES (?, ?, ?, 0, 'server', ?, ?)",
    ).run(id, project, number, holders, now);
  }

  private static claimFile(opts: { path: string; holder: string }): void {
    mkdirSync(dirname(opts.path), { recursive: true });
    writeFileSync(opts.path, opts.holder, { flag: 'wx' });
  }

  /** What a claim file holds: the id it was claimed for; `undefined` without a file. */
  private static holderOf(opts: { path: string }): string | undefined {
    return existsSync(opts.path) ? readFileSync(opts.path, 'utf8') : undefined;
  }

  /** The claim file of a number, beside the database: what a guard pinned to an older release reads. */
  private static claimOf(opts: { db: Database; project: string; number: number }): string {
    return join(
      dirname(opts.db.filename),
      basename(EventConstants.DEFAULT_DIRECTORY),
      EventConstants.FLOW_CLAIM_DIR,
      `${opts.project}-${opts.number}`,
    );
  }
}
