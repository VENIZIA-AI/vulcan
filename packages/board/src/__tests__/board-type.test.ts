import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { BoardSizesSample } from './board-sizes.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => {
  return BrowserPage.close();
});

const data: IBoardData = BoardSizesSample.of({ base: Date.now() - 100 * 60_000 });

/** Steps all done: the bar and the fraction of a flow of six, and of ten, must fit their column. */
const manySteps = (opts: { total: number }) => {
  return Array.from({ length: opts.total }, (_, index) => {
    return { text: `step ${index}`, done: true };
  });
};

/** The sample day, its first flow with the longest code the table is made for, its pull request in a named repository. */
const longest: IBoardData = {
  ...data,
  flows: data.flows.map((flow) => {
    return {
      ...flow,
      ...(flow.id === 'F-1' ? { id: 'VULZ-VULCAN-1234', steps: manySteps({ total: 6 }) } : {}),
      ...(flow.id === 'F-2' ? { steps: manySteps({ total: 10 }) } : {}),
      events: flow.events.map((event) => {
        return event.action === 'pr' ? { ...event, ref: { repo: 'acme/app', pr: 662 } } : event;
      }),
    };
  }),
};

interface IMeasured {
  titleWidth: number;
  family: string;
  size: string;
  line: string;
  rows: number[];
  cut: string[];
  pulls: string[];
  errors: string[];
}

/** The longest text each short column is made for, put into the first row of a tab. */
const longestIn = (opts: { vietnamese: boolean }): string => {
  const [age, chip, running] = opts.vietnamese
    ? ['! 59 phút', 'Chưa có việc', 'chưa có CI']
    : ['! 59 min', 'No work yet', 'running'];

  return `
    const first = document.querySelector('#list tr.row');
    if (first) {
      first.querySelector('.ago').classList.add('stale');
      first.querySelector('.ago time').textContent = '${age}';
      first.querySelector('.tk').textContent = '110.2M';
      const state = first.querySelector('.pr small');
      if (state) { state.textContent = '${running}'; state.previousSibling.previousSibling.textContent = '#1468'; }
      else first.querySelector('.sp2').textContent = '${chip}';
    }
  `;
};

/** In the page: the type of the body, the height of each work row, and every short value that its box cuts. */
const expressionOf = (opts: { vietnamese: boolean }): string => {
  return `(async () => {
  ${BoardTestPage.READY}
  if (${opts.vietnamese}) {
    document.getElementById('bLang').click();
    for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    ${BoardTestPage.READY}
  }
  ${BoardTestPage.SETTLE}
  const body = getComputedStyle(document.body);
  const rows = [];
  const cut = [];
  const pulls = [];
  for (const tab of ['running', 'paused', 'todo', 'done']) {
    document.getElementById('tab-' + tab).click();
    ${BoardTestPage.SETTLE}
    rows.push(...[...document.querySelectorAll('#list tr.row')].map((row) => row.getBoundingClientRect().height));
    pulls.push(...[...document.querySelectorAll('#list td.pr a')].map((link) => link.firstElementChild.nextSibling.textContent + ' | ' + link.title));
    ${longestIn(opts)}
    for (const node of document.querySelectorAll('#list th, #list tr.row td:not(.ti), #tick .tl time, #tick .tl .k, #dock .st, #dock .pick .x2, #dock .pick .nm b')) {
      if (node.getClientRects().length > 0 && node.scrollWidth > node.clientWidth + 1) {
        cut.push((node.className || node.tagName) + ': ' + node.textContent.trim());
      }
    }
  }
  return JSON.stringify({ titleWidth: document.querySelector('#list tr.row td.ti').getBoundingClientRect().width, family: body.fontFamily, size: body.fontSize, line: body.lineHeight, rows, cut: [...new Set(cut)], pulls, errors: window.__errs });
})()`;
};

const measure = async (opts: {
  width: number;
  dark: boolean;
  vietnamese: boolean;
}): Promise<IMeasured> => {
  const raw = await BrowserPage.measure<string>({
    html: BoardTestPage.fresh({ data: longest }),
    width: opts.width,
    dark: opts.dark,
    expression: expressionOf(opts),
  });

  return JSON.parse(raw);
};

const FONT = {
  family: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  size: '14px',
} as const;

/** The literal font values are one rule of the page, not of a width: they are asserted at this width only. */
const FONT_WIDTH = 1440;

describe.skipIf(!hasBrowser)('the type and the spacing of the board', () => {
  for (const width of [1440, 1280]) {
    for (const dark of [false, true]) {
      for (const vietnamese of [false, true]) {
        test(`${width}, ${dark ? 'dark' : 'light'}, ${vietnamese ? 'vi' : 'en'}: the font, rows of 34 to 36px, no value cut`, async () => {
          const measured = await measure({ width, dark, vietnamese });

          expect(measured.errors).toEqual([]);

          if (width === FONT_WIDTH) {
            expect(measured.family).toStartWith(FONT.family);
            expect(measured.size).toBe(FONT.size);
            expect(Number.parseFloat(measured.line)).toBeCloseTo(
              Number.parseFloat(FONT.size) * 1.6,
              1,
            );
          }

          expect(measured.rows.length).toBeGreaterThan(0);
          expect(
            measured.rows.filter((height) => {
              return height < 34 || height > 36;
            }),
          ).toEqual([]);
          expect(measured.cut).toEqual([]);
          expect(measured.titleWidth).toBeGreaterThanOrEqual(width === 1440 ? 300 : 180);
          expect(measured.pulls).toContain('#662 | acme/app#662');
        }, 30_000);
      }
    }
  }
});
