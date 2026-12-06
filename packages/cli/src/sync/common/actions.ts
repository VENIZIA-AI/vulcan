import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SyncStatuses } from './constants.ts';
import type { ISyncAction } from './types.ts';

export class SyncActions {
  /** The `apply` of an action that changes nothing. */
  static noChange(this: void): void {}

  /** A file sync leaves alone, with the reason. */
  static skipped(opts: { path: string; note: string }): ISyncAction {
    return {
      path: opts.path,
      status: SyncStatuses.SKIPPED,
      note: opts.note,
      apply: SyncActions.noChange,
    };
  }

  /** Writes `content`, making its folder first; `existing` (undefined: no file) decides created or replaced. */
  static write(opts: {
    path: string;
    existing: string | undefined;
    content: string;
    note?: string;
  }): ISyncAction {
    return {
      path: opts.path,
      ...(opts.note === undefined ? {} : { note: opts.note }),
      status: opts.existing === undefined ? SyncStatuses.CREATED : SyncStatuses.REPLACED,
      apply: () => {
        mkdirSync(dirname(opts.path), { recursive: true });
        writeFileSync(opts.path, opts.content);
      },
    };
  }
}
