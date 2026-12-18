import { z } from 'zod';
import {
  DurationMultipliers,
  DurationUnits,
  SizeMultipliers,
  SizeUnits,
} from '@venizia/vulcan-okf';
import type { IDuration, ISize } from '@venizia/vulcan-okf';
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

/** The shape of a config key that holds a quantity with a unit: an object `{ value, unit }`, never a bare number or a text such as `50MB`. */
export class QuantitySchemas {
  /** `{ value, unit }` with a unit of `DurationUnits`; `min` and `max` bound its length. `example` is what a refused value is told to be. */
  static duration(opts: { min: IDuration; max?: IDuration; example: string }) {
    const min = DurationMultipliers.toMilliseconds(opts.min);
    const max = opts.max === undefined ? undefined : DurationMultipliers.toMilliseconds(opts.max);

    return z
      .strictObject(
        {
          /** How many of the unit. */
          value: z.number(),
          /** One of the duration units. */
          unit: z.enum(DurationUnits.values()),
        },
        {
          error: (issue) => {
            return typeof issue.input === 'object' && issue.input !== null
              ? undefined
              : `a length of time is { value, unit }, such as ${opts.example}; unit is one of ${DurationUnits.values().join(', ')}`;
          },
        },
      )
      .refine(
        (duration) => {
          const milliseconds = DurationMultipliers.toMilliseconds(duration);

          return milliseconds >= min && (max === undefined || milliseconds <= max);
        },
        {
          message: `a length of time of at least ${opts.min.value} ${opts.min.unit}${opts.max === undefined ? '' : ` and at most ${opts.max.value} ${opts.max.unit}`}`,
        },
      );
  }

  /** `{ value, unit }` with a unit of `SizeUnits`; `example` is what a refused value is told to be. */
  static size(opts: { example: string }) {
    return z
      .strictObject(
        {
          /** How many of the unit; zero or more. */
          value: z.number().min(0),
          /** One of the size units. */
          unit: z.enum(SizeUnits.values()),
        },
        {
          error: (issue) => {
            return typeof issue.input === 'object' && issue.input !== null
              ? undefined
              : `a size is { value, unit }, such as ${opts.example}; unit is one of ${SizeUnits.values().join(', ')}`;
          },
        },
      )
      .refine(
        (size: ISize) => {
          return SizeMultipliers.toBytes(size) >= 0;
        },
        { message: 'a size of zero or more' },
      );
  }
}

/** A layout folder: 1 to 4 plain segments, never climbing, never absolute. */
export const LayoutFolderSchema = z.string().superRefine((value, context) => {
  const problem = LayoutFolder.layoutFolderProblem({ folder: value });

  if (problem !== undefined) {
    context.addIssue({ code: 'custom', message: problem });
  }
});
