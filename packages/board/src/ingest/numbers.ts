import type { Database } from 'bun:sqlite';
import { IngestDatabase } from './database.ts';
import { HTTP } from '@venizia/ignis-helpers/common';
import { getError } from '@venizia/ignis-helpers/core';
import { EventConstants } from '@venizia/vulcan/board';
import type { IIngestRegistered } from './types.ts';

/**
 * The flow numbers of a server. A number belongs to the `origin` of one database copy; a copy that brings a number another owns
 * gets a new one, which it uses from then on. The server never renames a line: the copy does, in what it sends.
 */
export class IngestNumbers {
  /** The number for the temporary id `key`; 409 with the one it has when it was given before. */
  static allocate(opts: { db: Database; project: string; origin: string; key: string }): {
    status: number;
    id: string;
  } {
    const { db, project, origin, key } = opts;

    return IngestNumbers.durably({
      db,
      project,
      run: () => {
        const given = db
          .query<{ id: string }, [string]>('SELECT flow_id AS id FROM flow_alias WHERE alias = ?')
          .get(key);

        if (given !== null) {
          return { status: HTTP.ResultCodes.RS_4.Conflict, id: given.id };
        }

        const number = IngestNumbers.nextOf({ db, project });
        const id = IngestNumbers.idOf({ project, number });
        const now = new Date().toISOString();

        IngestNumbers.own({ db, project, origin, number });
        IngestNumbers.raise({ db, project, above: number });
        db.query(
          "INSERT INTO flow (id, project, num, is_temp, origin, created) VALUES (?, ?, ?, 0, 'server', ?)",
        ).run(id, project, number, now);
        db.query('INSERT INTO flow_alias (alias, flow_id, created) VALUES (?, ?, ?)').run(
          key,
          id,
          now,
        );

        return { status: HTTP.ResultCodes.RS_2.Ok, id };
      },
    });
  }

  /**
   * Takes the numbers a copy gave out on its own: its own and the free ones stay, another's moves above every number of the
   * request. A retry gets the same answer, except for a pair whose new number is in the request: a local flow has it, so the old
   * number moves again. Marks the copy as registered. The caller checks `numbers`: integers 1 to 999,999,999, no repeats.
   */
  static register(opts: {
    db: Database;
    project: string;
    origin: string;
    numbers: number[];
  }): IIngestRegistered {
    const { db, project, origin, numbers } = opts;

    return IngestNumbers.durably({
      db,
      project,
      run: () => {
        const sent = new Set(numbers);
        let top = numbers.reduce(
          (most, number) => {
            return Math.max(most, number);
          },
          IngestNumbers.nextOf({ db, project }) - 1,
        );
        const answer: IIngestRegistered = { taken: [], aliased: [] };
        const move = db.query(
          'INSERT INTO ingest_moved (project, origin, from_num, to_num) VALUES (?, ?, ?, ?) ON CONFLICT (project, origin, from_num) DO UPDATE SET to_num = excluded.to_num',
        );

        for (const number of numbers) {
          let to = IngestNumbers.movedTo({ db, project, origin, number });

          if (to === undefined) {
            const owner = IngestNumbers.ownerOf({ db, project, number });

            const isKept = owner === undefined || owner === origin;

            if (isKept && owner === undefined) {
              IngestNumbers.own({ db, project, origin, number });
            }

            if (isKept) {
              answer.taken.push(number);

              continue;
            }
          }

          if (to === undefined || sent.has(to)) {
            top += 1;
            to = top;
            IngestNumbers.own({ db, project, origin, number: to });
            move.run(project, origin, number, to);
          }

          answer.aliased.push({
            from: IngestNumbers.idOf({ project, number }),
            to: IngestNumbers.idOf({ project, number: to }),
          });
        }

        IngestNumbers.raise({ db, project, above: top });
        db.query(
          'INSERT INTO ingest_copy (project, origin) VALUES (?, ?) ON CONFLICT (project, origin) DO NOTHING',
        ).run(project, origin);

        return answer;
      },
    });
  }

  /** The number this copy was moved to from `number`; `undefined` when it was not moved. */
  static movedTo(opts: {
    db: Database;
    project: string;
    origin: string;
    number: number;
  }): number | undefined {
    return opts.db
      .query<{ to: number }, [string, string, number]>(
        'SELECT to_num AS "to" FROM ingest_moved WHERE project = ? AND origin = ? AND from_num = ?',
      )
      .get(opts.project, opts.origin, opts.number)?.to;
  }

  /** Whether any copy of the project was moved from `from` to `to`. */
  static isMovedPair(opts: { db: Database; project: string; from: number; to: number }): boolean {
    return (
      opts.db
        .query('SELECT 1 FROM ingest_moved WHERE project = ? AND from_num = ? AND to_num = ?')
        .get(opts.project, opts.from, opts.to) !== null
    );
  }

  /** The origin that owns `number`; `undefined` while it is free. */
  static ownerOf(opts: { db: Database; project: string; number: number }): string | undefined {
    return opts.db
      .query<{ origin: string }, [string, number]>(
        'SELECT origin FROM ingest_number WHERE project = ? AND num = ?',
      )
      .get(opts.project, opts.number)?.origin;
  }

  /**
   * A line that names `number` is stored: the server gives out none below it again, and a free one becomes this copy's when
   * `isClaim`. Inside the transaction of the caller.
   */
  static keep(opts: {
    db: Database;
    project: string;
    origin: string;
    number: number;
    isClaim: boolean;
  }): void {
    IngestNumbers.makeProject(opts);

    if (opts.isClaim && IngestNumbers.ownerOf(opts) === undefined) {
      IngestNumbers.own(opts);
    }

    IngestNumbers.raise({ db: opts.db, project: opts.project, above: opts.number });
  }

  /** Whether this copy has registered its numbers of `project`. */
  static isRegistered(opts: { db: Database; project: string; origin: string }): boolean {
    return (
      opts.db
        .query('SELECT 1 FROM ingest_copy WHERE project = ? AND origin = ?')
        .get(opts.project, opts.origin) !== null
    );
  }

  /** A flow call, on disk before it is answered: a number is never given out twice. The project row is made on first use. */
  private static durably<TResult>(opts: {
    db: Database;
    project: string;
    run: () => TResult;
  }): TResult {
    const { db, project } = opts;

    return IngestDatabase.durably({
      db,
      run: () => {
        IngestNumbers.makeProject({ db, project });

        return opts.run();
      },
    });
  }

  private static makeProject(opts: { db: Database; project: string }): void {
    opts.db
      .query(
        'INSERT INTO project (key, name, created) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING',
      )
      .run(opts.project, opts.project, new Date().toISOString());
  }

  private static nextOf(opts: { db: Database; project: string }): number {
    return (
      opts.db
        .query<{ next: number }, [string]>('SELECT next FROM flow_counter WHERE project = ?')
        .get(opts.project)?.next ?? 1
    );
  }

  /** The counter goes past `above` and never back. */
  private static raise(opts: { db: Database; project: string; above: number }): void {
    opts.db
      .query(
        'INSERT INTO flow_counter (project, next) VALUES (?, ?) ON CONFLICT (project) DO UPDATE SET next = max(next, excluded.next)',
      )
      .run(opts.project, opts.above + 1);
  }

  private static own(opts: {
    db: Database;
    project: string;
    origin: string;
    number: number;
  }): void {
    if (opts.number > EventConstants.ITEM_NUMBER_MAX) {
      throw getError({
        statusCode: HTTP.ResultCodes.RS_5.InternalServerError,
        message: `no flow number above ${EventConstants.ITEM_NUMBER_MAX} is left for ${opts.project}`,
      });
    }

    opts.db
      .query('INSERT INTO ingest_number (project, num, origin) VALUES (?, ?, ?)')
      .run(opts.project, opts.number, opts.origin);
  }

  private static idOf(opts: { project: string; number: number }): string {
    return `${EventConstants.FLOW_PREFIX}-${opts.project}-${opts.number}`;
  }
}
