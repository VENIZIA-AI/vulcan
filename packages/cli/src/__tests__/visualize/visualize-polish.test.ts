import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { DEFAULT_CHROME } from '../../visualize/constants.ts';
import { KindsRender } from '../../visualize/kinds-render.ts';
import { LifecycleSchema } from '../../visualize/kinds-schema.ts';

const SCALE = [28, 20, 16, 13];

/** Two end states, each reached from the column of the other: both lines run through the gap between the rows. */
const lifecycle = LifecycleSchema.parse({
  states: [
    { id: 'draft', label: 'Draft', type: 'start' },
    { id: 'review', label: 'In review' },
    { id: 'approved', label: 'Approved' },
    { id: 'merged', label: 'Merged', type: 'end' },
    { id: 'closed', label: 'Closed', type: 'end' },
  ],
  transitions: [
    { from: 'draft', to: 'review', label: 'open the PR' },
    { from: 'review', to: 'draft', label: 'request changes' },
    { from: 'review', to: 'approved', label: 'approve' },
    { from: 'approved', to: 'merged', label: 'owner merges' },
    { from: 'review', to: 'closed', label: 'close' },
  ],
});

const html = KindsRender.lifecycleSection({
  ctx: { spec: { lifecycle }, chrome: DEFAULT_CHROME, fits: new Set<string>() },
});

/** The lines that go down, across and down again, as their five numbers. */
const bent = [...html.matchAll(/d="M([\d.]+) ([\d.]+)V([\d.]+)H([\d.]+)V([\d.]+)"/g)].map(
  (found) => {
    return found.slice(1).map(Number);
  },
);

describe('the page styles use four text sizes', () => {
  test.each(['assets.ts', 'kinds-css.ts', 'compare-css.ts'])(
    '%s has no size off the 28/20/16/13 scale',
    async (name) => {
      const text = await Bun.file(join(import.meta.dir, '../../visualize', name)).text();
      const sizes = [...text.matchAll(/(?:font-size:|font:(?:\d{3} )?)([\d.]+)px/g)].map(
        (found) => {
          return Number(found[1]);
        },
      );

      expect(sizes.length).toBeGreaterThan(0);
      expect(
        sizes.filter((size) => {
          return !SCALE.includes(size);
        }),
      ).toEqual([]);
    },
  );
});

describe('the cards of the idea map', () => {
  // A dashed arrow carries the class `branch` too, so a bare rule turns its label into a card.
  test('their style does not reach another element of the class', async () => {
    const text = await Bun.file(join(import.meta.dir, '../../visualize/assets.ts')).text();

    expect(text).toContain('.idea .branch{');
    expect(text.match(/`\.branch\{/g)).toBeNull();
  });
});

describe('the lines of a lifecycle', () => {
  test('two lines never run on top of each other', () => {
    const vertical = bent.flatMap(([x1 = 0, y1 = 0, level = 0, x2 = 0, y2 = 0]) => {
      return [
        { x: x1, from: Math.min(y1, level), to: Math.max(y1, level) },
        { x: x2, from: Math.min(y2, level), to: Math.max(y2, level) },
      ];
    });
    const shared = vertical.filter((one, index) => {
      return vertical.slice(index + 1).some((other) => {
        return other.x === one.x && other.from < one.to && one.from < other.to;
      });
    });

    expect(bent.length).toBe(2);
    expect(shared).toEqual([]);
  });

  test('no label, with its descenders and halo, sits on a line that runs across', () => {
    const labels = [
      ...html.matchAll(
        /<text class="ke kh" x="([\d.]+)" y="([\d.]+)" text-anchor="middle">([^<]+)</g,
      ),
    ].map((found) => {
      return {
        x: Number(found[1]),
        y: Number(found[2]),
        half: (found[3] ?? '').length * 3,
      };
    });
    const touching = labels.filter((label) => {
      return bent.some(([x1 = 0, , level = 0, x2 = 0]) => {
        return (
          level > label.y - 13 &&
          level < label.y + 8 &&
          Math.min(x1, x2) < label.x + label.half &&
          label.x - label.half < Math.max(x1, x2)
        );
      });
    });

    expect(labels.length).toBeGreaterThan(0);
    expect(touching).toEqual([]);
  });
});
