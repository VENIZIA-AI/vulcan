import type { Database } from 'bun:sqlite';
import { EventConstants, EventStoreConstants, RecordValue } from '@venizia/vulcan/board';
import {
  AliasChecks,
  EventLog,
  EventTypes,
  FlowAliases,
  ShipRejectReasons,
} from '@venizia/vulcan/ingest';
import type { IEvent } from '@venizia/vulcan/ingest';
import { IngestConstants, IngestStatuses } from './constants.ts';
import { IngestDatabase } from './database.ts';
import { IngestNumbers } from './numbers.ts';
import type { IIngestAnswer, IIngestEntry, IIngestRejected } from './types.ts';

/** An entry that can be stored: the line as it will be, and the flow numbers of its project that it names. */
interface IReadLine {
  seq: number;
  line: string;
  event: IEvent;
  project: string;
  numbers: number[];
}

/**
 * Stores a batch of lines of one database copy. A line is stored under the numbers it says or not at all: the server renames
 * none.
 */
export class IngestLines {
  private static readonly AT_ANY_AGE: ReadonlySet<string> = new Set([
    EventTypes.ALIAS,
    EventTypes.FLOW,
    EventTypes.QUEUE,
  ]);

  /**
   * One immediate transaction. A line already stored is acknowledged whatever it says now. 409, and nothing stored, when a new
   * line names a number the sender was moved from. A copy that has not registered claims the free numbers it names, and an event
   * naming a number of another copy is refused as `scope`.
   */
  static store(opts: {
    db: Database;
    origin: string;
    projects: string[];
    entries: IIngestEntry[];
    now: number;
    /** How many days the server keeps a line; default `IngestConstants.RETENTION_DAYS`. */
    maxAgeDays?: number;
  }): IIngestAnswer {
    const { db, origin, now } = opts;
    const oldest =
      now - (opts.maxAgeDays ?? IngestConstants.RETENTION_DAYS) * EventConstants.DAY_MS;
    const rejected: IIngestRejected[] = [];
    const read = opts.entries.flatMap((entry) => {
      const one = IngestLines.read({ ...opts, entry });

      if (typeof one === 'string') {
        rejected.push({ seq: entry.seq, reason: one });

        return [];
      }

      return [one];
    });

    return IngestDatabase.durably({
      db,
      run: (): IIngestAnswer => {
        const known = db.query('SELECT 1 FROM event WHERE project = ? AND id = ?');
        const insert = db.query(
          'INSERT INTO event (line, received_ms) VALUES (?, ?) ON CONFLICT (project, id) DO NOTHING',
        );
        const fresh = read.filter((one) => {
          return known.get(one.project, one.event.id) === null;
        });
        const left = fresh.filter((one) => {
          return !IngestLines.isKnownMove({ db, one });
        });

        const isBehind = left.some(({ project, numbers }) => {
          return numbers.some((number) => {
            return IngestNumbers.movedTo({ db, project, origin, number }) !== undefined;
          });
        });

        if (isBehind) {
          return { status: IngestStatuses.CONFLICT };
        }

        for (const one of left) {
          // The same id earlier in this batch: acknowledged, and it claims nothing.
          if (known.get(one.project, one.event.id) !== null) {
            continue;
          }

          const reason = IngestLines.refusalOf({ db, origin, one });

          if (reason !== undefined) {
            rejected.push({ seq: one.seq, reason });

            continue;
          }

          const { project, numbers } = one;
          const isClaim = !IngestNumbers.isRegistered({ db, project, origin });

          for (const number of numbers) {
            IngestNumbers.keep({ db, project, origin, number, isClaim });
          }

          // A line older than the server keeps is acknowledged and dropped here, its numbers held as above: stored, it would be
          // removed again, and a resend would bring it back. Not a move, a flow or a queue line: retention keeps some of those
          // at any age, and only it can tell which.
          if (IngestLines.AT_ANY_AGE.has(one.event.type) || Date.parse(one.event.ts) >= oldest) {
            insert.run(one.line, now);
          }
        }

        return {
          status: IngestStatuses.OK,
          rejected: rejected.toSorted((first, second) => {
            return first.seq - second.seq;
          }),
        };
      },
    });
  }

  /**
   * The line saying a move this server made, for this copy or another of the project (a parent sends its children's): the pair is
   * known, so the line is acknowledged and not stored.
   */
  private static isKnownMove(opts: { db: Database; one: IReadLine }): boolean {
    const { type, flowId, ref } = opts.one.event;
    const { project } = opts.one;

    if (type !== EventTypes.ALIAS || flowId === undefined || ref === undefined) {
      return false;
    }

    const from = IngestLines.numberOf({ id: flowId, project });
    const to = IngestLines.numberOf({ id: ref, project });

    return (
      from !== undefined &&
      to !== undefined &&
      IngestNumbers.isMovedPair({ db: opts.db, project, from, to })
    );
  }

  private static refusalOf(opts: {
    db: Database;
    origin: string;
    one: IReadLine;
  }): string | undefined {
    const { db, origin, one } = opts;
    const { project, numbers } = one;
    const alias = AliasChecks.refusalOf({ db, event: one.event });

    if (alias !== undefined || IngestNumbers.isRegistered({ db, project, origin })) {
      return alias;
    }

    const isTaken = numbers.some((number) => {
      const owner = IngestNumbers.ownerOf({ db, project, number });

      return owner !== undefined && owner !== origin;
    });

    return isTaken ? ShipRejectReasons.SCOPE : undefined;
  }

  /** The line as it is to be stored, or why it is refused. */
  private static read(opts: {
    entry: IIngestEntry;
    projects: string[];
    now: number;
  }): IReadLine | string {
    const { seq, line } = opts.entry;

    if (Buffer.byteLength(line) > EventStoreConstants.MAX_LINE_BYTES) {
      return ShipRejectReasons.TOO_BIG;
    }

    const event = EventLog.parse({ line });
    const project = event?.project;

    if (
      event === undefined ||
      project === undefined ||
      !IngestConstants.EVENT_ID.test(event.id) ||
      Number.isNaN(Date.parse(event.ts))
    ) {
      return ShipRejectReasons.BAD_EVENT;
    }

    if (!opts.projects.includes(project)) {
      return ShipRejectReasons.SCOPE;
    }

    const named =
      event.type === EventTypes.ALIAS ? [event.ref] : [event.flowId, ...(event.queue ?? [])];

    const written = [event.flowId, event.ref, ...(event.queue ?? [])];

    if (
      written.some((id) => {
        return id !== undefined && IngestLines.isOddNumber({ id });
      })
    ) {
      return ShipRejectReasons.BAD_EVENT;
    }

    const stored = IngestLines.rewritten({ line, latest: opts.now + IngestConstants.LATEST_MS });

    // Written out again a line can be longer (`1e5` is `100000`), and the database holds no longer one.
    if (Buffer.byteLength(stored) > EventStoreConstants.MAX_LINE_BYTES) {
      return ShipRejectReasons.TOO_BIG;
    }

    return {
      seq,
      line: stored,
      event,
      project,
      numbers: named.flatMap((id) => {
        return id === undefined ? [] : (IngestLines.numberOf({ id, project }) ?? []);
      }),
    };
  }

  /**
   * The line written out again from what was judged, so a key named twice has one value for the rules and for the columns of the
   * database, with `ts` and `said.at` in one form and no later than `latest`.
   */
  private static rewritten(opts: { line: string; latest: number }): string {
    const value: unknown = JSON.parse(opts.line);

    if (!RecordValue.isRecord(value)) {
      return opts.line;
    }

    const { ts, said } = value;

    const bounded = (time: unknown): unknown => {
      const ms = typeof time === 'string' ? Date.parse(time) : Number.NaN;

      return Number.isNaN(ms) ? time : new Date(Math.min(ms, opts.latest)).toISOString();
    };

    return JSON.stringify({
      ...value,
      ts: bounded(ts),
      ...(RecordValue.isRecord(said) && said['at'] !== undefined
        ? { said: { ...said, at: bounded(said['at']) } }
        : {}),
    });
  }

  /** A number written another way than a server gives it: the older `F-<n>`, a leading zero, past the largest. */
  private static isOddNumber(opts: { id: string }): boolean {
    return (
      EventConstants.FLOW_LEGACY.test(opts.id) ||
      (EventConstants.FLOW_NUMBERED.test(opts.id) && !FlowAliases.isNumber(opts))
    );
  }

  /** The number of a flow id of `project`; `undefined` for a temporary id, or one of another project. */
  private static numberOf(opts: { id: string; project: string }): number | undefined {
    const { id, project } = opts;

    return FlowAliases.isNumber({ id }) &&
      id.startsWith(`${EventConstants.FLOW_PREFIX}-${project}-`)
      ? Number(id.slice(id.lastIndexOf('-') + 1))
      : undefined;
  }
}
