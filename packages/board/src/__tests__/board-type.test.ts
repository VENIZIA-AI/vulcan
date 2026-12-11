import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { BoardSizesSample } from './board-sizes.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';
const data: IBoardData = BoardSizesSample.of({ base: Date.now() - 100 * 60_000 });
/** Steps all done: the bar and the fraction of a flow of six, and of ten, must fit their column. */
const manySteps = (opts: { total: number }) =>
  Array.from({ length: opts.total }, (_, index) => ({ text: `step ${index}`, done: true }));
/** The sample day, its first flow with the longest code the table is made for, its pull request in a named repository. */
const longest: IBoardData = {
  ...data,
  flows: data.flows.map((flow) => ({
    ...flow,
    ...(flow.id === 'F-1' ? { id: 'VULZ-VULCAN-1234', steps: manySteps({ total: 6 }) } : {}),
    ...(flow.id === 'F-2' ? { steps: manySteps({ total: 10 }) } : {}),
    events: flow.events.map((event) =>
      event.action === 'pr' ? { ...event, ref: { repo: 'acme/app', pr: 662 } } : event,
    ),
  })),
};

interface IMeasured {
  titleWidth: number;
  button: string;
  stored: string[];
  mode: string;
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
const expressionOf = (opts: { vietnamese: boolean; mono: boolean }): string => `(async () => {
  ${BoardTestPage.READY}
  if (${opts.vietnamese}) {
    document.getElementById('bLang').click();
    for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    ${BoardTestPage.READY}
  }
  if (${opts.mono}) {
    document.getElementById('bFont').click();
    ${BoardTestPage.SETTLE}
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
  const stored = Object.entries(localStorage).filter(([key]) => key.endsWith(':font')).map(([, value]) => value);
  return JSON.stringify({ titleWidth: document.querySelector('#list tr.row td.ti').getBoundingClientRect().width, button: document.getElementById('bFont').textContent, stored, mode: document.documentElement.dataset.font, family: body.fontFamily, size: body.fontSize, line: body.lineHeight, rows, cut: [...new Set(cut)], pulls, errors: window.__errs });
})()`;

const measure = async (opts: {
  width: number;
  dark: boolean;
  vietnamese: boolean;
  mono: boolean;
}): Promise<IMeasured> => {
  const raw = await BrowserPage.measure<string>({
    html: BoardTestPage.html({ data: longest }).replace(
      DATA_TAG,
      `<script>localStorage.clear()</script>${DATA_TAG}`,
    ),
    width: opts.width,
    dark: opts.dark,
    expression: expressionOf(opts),
  });

  return JSON.parse(raw);
};

const FONTS = {
  system: {
    family: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
    size: '14px',
    button: { en: 'font: system', vi: 'chữ: hệ thống' },
  },
  mono: {
    family:
      '"JetBrains Mono", "Noto Sans Mono", "Liberation Mono", "DejaVu Sans Mono", ui-monospace, monospace',
    size: '13px',
    button: { en: 'font: mono', vi: 'chữ: mono' },
  },
} as const;

describe.skipIf(!hasBrowser)('the type and the spacing of the board', () => {
  for (const mode of ['system', 'mono'] as const) {
    for (const width of [1440, 1280]) {
      for (const dark of [false, true]) {
        for (const vietnamese of [false, true]) {
          test(`${mode}, ${width}, ${dark ? 'dark' : 'light'}, ${vietnamese ? 'vi' : 'en'}: the font, rows of 34 to 36px, no value cut`, async () => {
            const measured = await measure({ width, dark, vietnamese, mono: mode === 'mono' });
            const font = FONTS[mode];

            expect(measured.errors).toEqual([]);
            expect(measured.mode).toBe(mode);
            expect(measured.button).toBe(font.button[vietnamese ? 'vi' : 'en']);
            expect(measured.stored).toEqual(mode === 'mono' ? ['mono'] : []);
            expect(measured.family).toStartWith(font.family);
            expect(measured.size).toBe(font.size);
            expect(Number.parseFloat(measured.line)).toBeCloseTo(
              Number.parseFloat(font.size) * 1.6,
              1,
            );
            expect(measured.rows.length).toBeGreaterThan(0);
            expect(measured.rows.filter((height) => height < 34 || height > 36)).toEqual([]);
            expect(measured.cut).toEqual([]);
            expect(measured.titleWidth).toBeGreaterThanOrEqual(width === 1440 ? 300 : 180);
            expect(measured.pulls).toContain('#662 | acme/app#662');
          }, 30_000);
        }
      }
    }
  }
});
