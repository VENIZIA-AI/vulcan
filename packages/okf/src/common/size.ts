import { ConstClass } from './types.ts';
import type { IUnit, TConstValue } from './types.ts';

/** The size units, smallest first; each is 1024 times the one before. */
export class SizeUnits extends ConstClass {
  static readonly BYTE = 'byte';
  static readonly KILOBYTE = 'kilobyte';
  static readonly MEGABYTE = 'megabyte';
  static readonly GIGABYTE = 'gigabyte';
  static readonly TERABYTE = 'terabyte';
}

/** One of the `SizeUnits` values, such as `'megabyte'`. */
export type TSizeUnit = TConstValue<typeof SizeUnits>;

/** A size: `value` counted in `unit`. The value may be fractional. */
export interface ISize extends IUnit<TSizeUnit> {}

/** Converts an `ISize` to bytes. */
export class SizeMultipliers {
  private static readonly BYTES: Record<TSizeUnit, number> = {
    [SizeUnits.BYTE]: 1,
    [SizeUnits.KILOBYTE]: 1024,
    [SizeUnits.MEGABYTE]: 1024 ** 2,
    [SizeUnits.GIGABYTE]: 1024 ** 3,
    [SizeUnits.TERABYTE]: 1024 ** 4,
  };

  /** Whole bytes, rounded as `SizeMultipliers.toBytes` of IGNIS rounds. */
  static toBytes(opts: ISize): number {
    return Math.round(opts.value * SizeMultipliers.BYTES[opts.unit]);
  }
}
