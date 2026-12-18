import { ConstClass } from './types.ts';
import type { TConstValue } from './types.ts';

/** The time units of a length of time, smallest first. */
export class DurationUnits extends ConstClass {
  static readonly MILLISECOND = 'millisecond';
  static readonly SECOND = 'second';
  static readonly MINUTE = 'minute';
  static readonly HOUR = 'hour';
  static readonly DAY = 'day';
}

/** One of the `DurationUnits` values, such as `'second'`. */
export type TDurationUnit = TConstValue<typeof DurationUnits>;

/** A length of time: `value` counted in `unit`. The value may be fractional. */
export interface IDuration {
  unit: TDurationUnit;
  value: number;
}

/** Converts an `IDuration` to milliseconds. */
export class DurationMultipliers {
  private static readonly MILLISECONDS: Record<TDurationUnit, number> = {
    [DurationUnits.MILLISECOND]: 1,
    [DurationUnits.SECOND]: 1000,
    [DurationUnits.MINUTE]: 60_000,
    [DurationUnits.HOUR]: 3_600_000,
    [DurationUnits.DAY]: 86_400_000,
  };

  /** Whole milliseconds; a fraction of a millisecond is dropped. */
  static toMilliseconds(opts: IDuration): number {
    return Math.floor(opts.value * DurationMultipliers.MILLISECONDS[opts.unit]);
  }
}
