import { z } from 'zod';
import { LayoutFolder } from '../../common/layout-folder.ts';

export class RemovedKeySchema {
  /** A key that was removed: optional, and refused when present with `message`, instead of a bare "unrecognized key". */
  static of(opts: { message: string }) {
    return z
      .unknown()
      .superRefine((_value, context) => {
        context.addIssue({ code: 'custom', message: opts.message });
      })
      .optional();
  }
}

/** A layout folder: 1 to 4 plain segments, never climbing, never absolute. */
export const LayoutFolderSchema = z.string().superRefine((value, context) => {
  const problem = LayoutFolder.layoutFolderProblem({ folder: value });

  if (problem !== undefined) {
    context.addIssue({ code: 'custom', message: problem });
  }
});
