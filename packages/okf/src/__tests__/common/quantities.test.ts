import { describe, expect, test } from 'bun:test';
import { DurationMultipliers, DurationUnits, SizeMultipliers, SizeUnits } from '../../index.ts';

describe('DurationMultipliers.toMilliseconds', () => {
  test('converts each unit', () => {
    expect(DurationMultipliers.toMilliseconds({ value: 10, unit: DurationUnits.SECOND })).toBe(
      10_000,
    );
    expect(DurationMultipliers.toMilliseconds({ value: 1, unit: DurationUnits.MINUTE })).toBe(
      60_000,
    );
    expect(DurationMultipliers.toMilliseconds({ value: 2, unit: DurationUnits.HOUR })).toBe(
      7_200_000,
    );
    expect(DurationMultipliers.toMilliseconds({ value: 30, unit: DurationUnits.DAY })).toBe(
      2_592_000_000,
    );
    expect(
      DurationMultipliers.toMilliseconds({ value: 1500, unit: DurationUnits.MILLISECOND }),
    ).toBe(1500);
  });

  test('keeps a fraction of a larger unit and rounds one of a millisecond', () => {
    expect(DurationMultipliers.toMilliseconds({ value: 1.5, unit: DurationUnits.DAY })).toBe(
      129_600_000,
    );
    expect(
      DurationMultipliers.toMilliseconds({ value: 0.4, unit: DurationUnits.MILLISECOND }),
    ).toBe(0);
    expect(
      DurationMultipliers.toMilliseconds({ value: 0.5, unit: DurationUnits.MILLISECOND }),
    ).toBe(1);
  });

  test('the units are the five a config accepts', () => {
    expect(DurationUnits.values()).toEqual(['millisecond', 'second', 'minute', 'hour', 'day']);
  });
});

describe('SizeMultipliers.toBytes', () => {
  test('a unit is a power of 1024', () => {
    expect(SizeMultipliers.toBytes({ value: 50, unit: SizeUnits.MEGABYTE })).toBe(52_428_800);
    expect(SizeMultipliers.toBytes({ value: 1, unit: SizeUnits.GIGABYTE })).toBe(1_073_741_824);
    expect(SizeMultipliers.toBytes({ value: 1, unit: SizeUnits.KILOBYTE })).toBe(1024);
    expect(SizeMultipliers.toBytes({ value: 7, unit: SizeUnits.BYTE })).toBe(7);
    expect(SizeMultipliers.toBytes({ value: 1, unit: SizeUnits.TERABYTE })).toBe(1024 ** 4);
  });

  test('a fraction of a byte is rounded', () => {
    expect(SizeMultipliers.toBytes({ value: 1.5, unit: SizeUnits.KILOBYTE })).toBe(1536);
    expect(SizeMultipliers.toBytes({ value: 0.4, unit: SizeUnits.BYTE })).toBe(0);
    expect(SizeMultipliers.toBytes({ value: 0.5, unit: SizeUnits.BYTE })).toBe(1);
  });
});
