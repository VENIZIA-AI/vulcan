import type { Database } from 'bun:sqlite';
import { Fallback } from '../common/fallback.ts';
import { RecordValue } from '../common/record.ts';
import { EventTypes } from '../events/common/index.ts';
import { FlowAliases } from '../events/flow-aliases.ts';

/**
 * The numbers a flow of this database was moved away from. A line already stored keeps the old one; what is sent names the new
 * one, since a server that moved a number takes no line under it.
 */
export class MovedNumbers {
  /** Every numbered pair of `flow_alias`; a temporary id is not one, and goes out as it is. */
  static of(opts: { db: Database }): ReadonlyMap<string, string> {
    return new Map(
      opts.db
        .query<{ alias: string; flowId: string }, []>(
          'SELECT alias, flow_id AS flowId FROM flow_alias',
        )
        .all()
        .filter(({ alias }) => {
          return FlowAliases.isNumber({ id: alias });
        })
        .map(({ alias, flowId }) => {
          return [alias, flowId];
        }),
    );
  }

  /**
   * The line as it goes out: `flowId` and `queue` under the new ids, and the `ref` of an alias line, whose `flowId` is the old id
   * it speaks of. A line that names no moved number, or does not parse, stays byte for byte.
   */
  static rename(opts: { line: string; moved: ReadonlyMap<string, string> }): string {
    const { line, moved } = opts;

    if (moved.size === 0) {
      return line;
    }

    const event: unknown = Fallback.of({
      read: () => {
        return JSON.parse(line);
      },
      orElse: undefined,
    });

    if (!RecordValue.isRecord(event)) {
      return line;
    }

    const isAlias = event['type'] === EventTypes.ALIAS;
    const key = isAlias ? 'ref' : 'flowId';
    const id = MovedNumbers.newIdOf({ value: event[key], moved });
    const queue = Array.isArray(event['queue']) ? event['queue'] : [];
    const isQueued =
      !isAlias &&
      queue.some((one) => {
        return MovedNumbers.newIdOf({ value: one, moved }) !== undefined;
      });

    if (id === undefined && !isQueued) {
      return line;
    }

    return JSON.stringify({
      ...event,
      ...(id === undefined ? {} : { [key]: id }),
      ...(isQueued
        ? {
            queue: [
              ...new Set(
                queue.map((one) => {
                  return MovedNumbers.newIdOf({ value: one, moved }) ?? one;
                }),
              ),
            ],
          }
        : {}),
    });
  }

  private static newIdOf(opts: {
    value: unknown;
    moved: ReadonlyMap<string, string>;
  }): string | undefined {
    return typeof opts.value === 'string' ? opts.moved.get(opts.value) : undefined;
  }
}
