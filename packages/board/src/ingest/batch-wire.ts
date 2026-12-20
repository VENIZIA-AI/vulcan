import { RecordValue } from '@venizia/vulcan/board';
import { Fallback } from '@venizia/vulcan/board/shared';
import type { IIngestEntry, IIngestRejected } from './types.ts';

/** The batch of the contract and its ack, the same over every transport. */
export class IngestBatchWire {
  /** `undefined` when `batch` or `events` is not what the contract says. */
  static read(opts: {
    body: Record<string, unknown>;
  }): { batch: number; entries: IIngestEntry[] } | undefined {
    const { batch, events } = opts.body;

    if (typeof batch !== 'number' || !Number.isSafeInteger(batch) || !Array.isArray(events)) {
      return undefined;
    }

    const entries = events.flatMap((one: unknown): IIngestEntry[] => {
      if (
        !RecordValue.isRecord(one) ||
        typeof one['seq'] !== 'number' ||
        !Number.isSafeInteger(one['seq'])
      ) {
        return [];
      }

      // A value nested deep enough cannot be written out again; no line a client keeps is.
      const line = Fallback.of({
        read: () => {
          return JSON.stringify(one['event']);
        },
        orElse: undefined,
      });

      return line === undefined ? [] : [{ seq: one['seq'], line }];
    });

    return entries.length === events.length ? { batch, entries } : undefined;
  }

  /** The fields of an ack beside `v` and `status`: a server keeps no state of a batch, so `base` is the batch itself. */
  static ack(opts: { batch: number; rejected: IIngestRejected[] }): Record<string, unknown> {
    const { batch, rejected } = opts;

    return { batch, base: batch, got: [], flagged: rejected.length === 0 ? [] : [batch], rejected };
  }
}
