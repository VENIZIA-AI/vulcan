import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const VIETNAMESE =
  'Tối ưu PGlite self-order (giữ PGlite, offline-first) và đánh số phiên bản x.y.z-a theo kế hoạch phát hành của quầy';
const TITLES = [
  VIETNAMESE.normalize('NFC'),
  VIETNAMESE.normalize('NFD'),
  '注文システムの最適化とオフライン対応の計画をまとめて公開するための作業項目の一覧です'.repeat(2),
  'Release the counter app 🚀👨‍👩‍👧‍👦 with every receipt printer the shop owners asked about 🎉🎉🎉'.repeat(
    2,
  ),
];

/** The sample day with one flow being done per title, each long and with a next step to show after it. */
const longTitled = (): IBoardData => {
  const data = sampleData({ base: Date.now() - 100 * 60_000 });
  const flows = data.flows.filter((flow) => flow.id !== 'Unsorted').slice(0, TITLES.length);

  return {
    ...data,
    flows: TITLES.flatMap((title, index) => {
      const flow = flows[index];

      return flow === undefined
        ? []
        : [{ ...flow, state: 'doing' as const, title, next: VIETNAMESE.normalize('NFD') }];
    }),
  };
};

/**
 * In the page: how far past its cell each part of a title cell shows (its box cut by every ancestor that clips), the
 * tooltip left on a row that was clicked, and how many rows were drawn.
 */
const MEASURE = `(async () => {
  ${BoardTestPage.READY}
  const settle = async () => { ${BoardTestPage.SETTLE} };
  const spill = [];
  for (const cell of document.querySelectorAll('#list tr.row td.ti')) {
    const edge = cell.getBoundingClientRect().right;
    for (const part of cell.querySelectorAll('*:not(.tip)')) {
      let right = part.getBoundingClientRect().right;
      for (let node = part.parentElement; node !== null && node !== cell.parentElement; node = node.parentElement) {
        if (getComputedStyle(node).overflowX !== 'visible') right = Math.min(right, node.getBoundingClientRect().right);
      }
      if (right > edge + 0.5) spill.push({ part: part.className || part.tagName, past: Math.round(right - edge) });
    }
  }
  const row = document.querySelector('#list tr.row');
  row.querySelector('.rowbtn').focus();
  row.querySelector('.rowbtn').click();
  await settle();
  await settle();
  const tip = getComputedStyle(document.querySelector('#list tr.row.on .tip'));
  return JSON.stringify({
    spill,
    nows: document.querySelectorAll('#list .c-now').length,
    tipShown: tip.display !== 'none' && Number(tip.opacity) > 0,
    titles: [...document.querySelectorAll('#list .c-title')].map((node) => node.textContent),
    errors: window.__errs,
  });
})()`;

interface IMeasured {
  spill: { part: string; past: number }[];
  nows: number;
  tipShown: boolean;
  titles: string[];
  errors: string[];
}

describe.skipIf(!hasBrowser)('long titles in the work list', () => {
  const measure = async (opts: { width: number }): Promise<IMeasured> => {
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data: longTitled() }),
      width: opts.width,
      dark: false,
      expression: MEASURE,
    });

    return JSON.parse(raw);
  };

  test.each([1600, 1100, 800])(
    'at %i px nothing of a title cell shows over the next column, and a clicked row keeps no tooltip',
    async (width) => {
      const measured = await measure({ width });

      expect(measured.errors).toEqual([]);
      expect(measured.titles).toHaveLength(TITLES.length);
      expect(measured.nows).toBe(TITLES.length);
      expect(measured.spill).toEqual([]);
      expect(measured.tipShown).toBe(false);
    },
    30_000,
  );
});

// DejaVu Sans Mono draws the second mark of a letter such as ố or ế beside it, into the next cell.
test('the mono font is DejaVu Sans Mono only after the fonts that stack Vietnamese marks', () => {
  const css = readFileSync(join(import.meta.dir, '../ui/styles/base.css'), 'utf8');
  const at = (font: string): number => css.indexOf(`'${font}'`);

  for (const font of ['JetBrains Mono', 'Noto Sans Mono', 'Liberation Mono']) {
    expect(at(font)).toBeGreaterThan(-1);
    expect(at(font)).toBeLessThan(at('DejaVu Sans Mono'));
  }
});
