import { describe, expect, test } from 'bun:test';
import { CompareChecks } from '../../visualize/compare-validate.ts';
import { VisualizeLimits } from '../../visualize/constants.ts';
import { SpecPrimitives } from '../../visualize/primitives.ts';
import { Theme } from '../../visualize/theme.ts';

describe('SpecPrimitives', () => {
  test('a line of text holds no bidi isolate, U+2066 to U+2069', () => {
    const line = SpecPrimitives.text({ max: 10 });

    expect(line.safeParse('plain').success).toBe(true);

    for (const code of [0x2066, 0x2067, 0x2068, 0x2069]) {
      expect(line.safeParse(`a${String.fromCodePoint(code)}b`).success, code.toString(16)).toBe(
        false,
      );
    }
  });

  test('an id has at most 32 characters', () => {
    expect(SpecPrimitives.ID.safeParse(`a${'b'.repeat(31)}`).success).toBe(true);
    expect(SpecPrimitives.ID.safeParse(`a${'b'.repeat(32)}`).success).toBe(false);
  });

  test('a grid place runs from 0 to the last column', () => {
    expect(SpecPrimitives.GRID.safeParse(0).success).toBe(true);
    expect(SpecPrimitives.GRID.safeParse(-1).success).toBe(false);
    expect(SpecPrimitives.GRID.safeParse(VisualizeLimits.MAX_GRID - 1).success).toBe(true);
    expect(SpecPrimitives.GRID.safeParse(VisualizeLimits.MAX_GRID).success).toBe(false);
  });
});

describe('CompareChecks.blockersOf', () => {
  test('a box on the leg down the target column is crossed', () => {
    const cells = new Map([['1,2', 'between']]);

    expect(
      CompareChecks.blockersOf({ from: { row: 0, col: 0 }, to: { row: 2, col: 2 }, cells }),
    ).toEqual(['between']);
  });
});

describe('the contrast a colour needs', () => {
  test('text needs 4.5 and a mark 3 (WCAG AA)', () => {
    expect([Theme.TEXT_RATIO, Theme.MARK_RATIO]).toEqual([4.5, 3]);
  });
});
