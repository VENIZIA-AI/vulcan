import { z } from 'zod';
import { DurationUnits, SizeUnits } from '@venizia/vulcan-okf';
import { QuantitySchemas, RemovedKeySchema } from '../../common/schema.ts';
import { EventConstants } from '../../../events/common/constants.ts';
import { TransportsSchema } from './transports.ts';

export const EVENTS_SECTION = {
  /**
   * The agent event log: one row per thing an agent did (a session started, a message sent, an
   * owner is needed), summaries only, in the database `.agents/local/vulz.db`. `hooks: { use: true }` makes
   * `vulcan project sync` install the Claude Code hooks that write it; `vulcan event add` writes it for any
   * other agent whatever this says. Off by default; written to the manifest only when `hooks.use` is true or a limit is set.
   */
  events: z
    .strictObject({
      /** `{ use: true }` makes `vulcan project sync` install the hooks that write the event log; default `{ use: false }`. */
      hooks: z
        .discriminatedUnion('use', [
          z.strictObject({ use: z.literal(false) }),
          z.strictObject({ use: z.literal(true) }),
        ])
        .default({ use: false }),
      /** Moved to `hooks.use`: the key is refused with what to do. */
      log: RemovedKeySchema.of({
        message:
          'moved: write `hooks: { use: <the same value> }` in its place; `bun node_modules/.bin/vulcan config codemod events-use . --write` (or `bun node_modules/.bin/vulcan migrate apply`) rewrites the file',
      }),
      /** Gone with the day files: the key is refused with what to do. */
      dir: RemovedKeySchema.of({
        message: `gone: ${EventConstants.DIR_GONE}; before you delete the key, copy <dir>/.flow-ids (and the day files, if you want them as an archive) into .agents/local/events/ so the flow numbers go on`,
      }),
      /**
       * How much of the log is kept, as rows removed oldest first: `maxSize` for what the database holds, `maxAge` for
       * their age. The defaults, when `hooks.use` is on, are `{ value: 50, unit: 'megabyte' }` and `{ value: 30, unit: 'day' }`.
       */
      maxSize: QuantitySchemas.size({
        example: `{ value: 50, unit: '${SizeUnits.MEGABYTE}' }`,
      }).optional(),
      /** Gone with the day files: the key is refused with what to do. */
      maxFiles: RemovedKeySchema.of({
        message:
          'gone: the event log is one database whose rows go by maxSize and maxAge; `bun node_modules/.bin/vulcan config codemod events-store . --write` (or `bun node_modules/.bin/vulcan migrate apply`) deletes the key',
      }),
      /** Oldest age a row may reach; at least 1 day, default 30 days when `hooks.use` is on. */
      maxAge: QuantitySchemas.duration({
        min: { value: 1, unit: DurationUnits.DAY },
        example: `{ value: 30, unit: '${DurationUnits.DAY}' }`,
      }).optional(),
      /** Renamed: the key is refused with what to do. */
      maxAgeDays: RemovedKeySchema.of({
        message:
          "renamed: write `maxAge: { value: <the same number>, unit: 'day' }`; `bun node_modules/.bin/vulcan config codemod quantities . --write` (or `bun node_modules/.bin/vulcan migrate apply`) rewrites the file",
      }),
      /**
       * `{ use: true }` makes `vulcan project sync` install a git `post-commit` hook that logs a commit you make in your own
       * shell on the flow of its branch, else on the one flow that is `doing`; it needs `hooks.use` on, and it never blocks or slows a commit.
       * Default `{ use: false }`.
       */
      postCommit: z.strictObject({ use: z.boolean() }).default({ use: false }),
      /**
       * Where the event log is shipped, one named entry per destination: another project's database (`parent`), `http`, `tcp` or `udp`.
       * An entry ships only when this machine's profile agrees by name and type; default `[]`.
       */
      transports: TransportsSchema,
    })
    .default({ hooks: { use: false }, postCommit: { use: false }, transports: [] }),
};
