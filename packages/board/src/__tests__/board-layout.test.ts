import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

interface ILayout {
  innerWidth: number;
  scrollWidth: number;
  bodyScrollWidth: number;
  rowCount: number;
  firstId: string | undefined;
  holderOfFirst: string;
  detailScrollWidth: number;
  agentsListed: string[];
  errors: string[];
  title: string;
  heading: string;
  headerText: string;
  storageKeys: string[];
  logo: string | null;
}

/** Words of one organisation or of the old host: none may be in what the page itself says. */
const NOT_A_DEFAULT = /venizia|\bphát\b|ignis|ardor|claude|đồng bộ/i;

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

/** The page, its storage emptied before the application reads it. */
const htmlOf = (opts: { data: IBoardData }): string =>
  BoardTestPage.html(opts).replace(
    '<script type="application/json"',
    '<script>localStorage.clear()</script><script type="application/json"',
  );

/** Runs in the page: counts the rows of every tab, opens the first flow, then reads whether anything sticks out. */
const MEASURE = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const settle = async () => { ${BoardTestPage.SETTLE} };
  const rowCount = [...document.querySelectorAll('#work [role="tab"] b')].reduce((sum, count) => sum + Number(count.textContent), 0);
  // A click on a tab writes to the storage, so the prefix check has a key to read.
  document.getElementById('tab-paused').click();
  await settle();
  document.getElementById('tab-running').click();
  await settle();
  const first = document.querySelector('#list tr.row');
  first.querySelector('.rowbtn').click();
  await settle();
  const detail = document.getElementById('detail');
  return JSON.stringify({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    rowCount,
    firstId: first.dataset.id,
    holderOfFirst: first.querySelector('td.ag').textContent,
    detailScrollWidth: detail.scrollWidth - detail.clientWidth,
    agentsListed: [...document.querySelectorAll('#dock .arow[data-agent]')].map((row) => row.dataset.agent),
    errors: window.__errs,
    title: document.title,
    heading: document.getElementById('boardTitle').textContent,
    headerText: document.querySelector('header.bar').innerText,
    storageKeys: Object.keys(localStorage),
    logo: (document.querySelector('#mark img') || {}).src || null,
  });
})()`;

/** Runs in the page: the text of an empty board, then the same after a switch to Vietnamese. */
const MEASURE_EMPTY = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const en = document.body.innerText;
  document.getElementById('bLang').click();
  ${BoardTestPage.SETTLE}
  return JSON.stringify({ en, vi: document.body.innerText, lang: document.documentElement.lang, errors: window.__errs });
})()`;

describe.skipIf(!hasBrowser)('the board page in a real browser', () => {
  const LOGO = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>').toString('base64')}`;
  // The lines are placed in the last two hours, so the day's merged flow is in the Done tab whenever this runs.
  const data = sampleData({ base: Date.now() - 100 * 60_000 });
  const work = data.flows.filter((flow) => flow.id !== 'Unsorted');
  const ask = work.find((flow) => flow.state === 'ask');
  const html = htmlOf({ data });

  for (const [width, dark] of [
    [1440, false],
    [1440, true],
    [960, false],
  ] as const) {
    test(`${width}px, ${dark ? 'dark' : 'light'}: nothing sticks out sideways, every flow is in a tab, and the page is neutral`, async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width,
        dark,
        expression: MEASURE,
      });
      const layout: ILayout = JSON.parse(raw);

      expect(layout.innerWidth).toBe(width);
      expect(layout.scrollWidth, 'the page scrolls sideways').toBeLessThanOrEqual(width + 1);
      expect(layout.bodyScrollWidth, 'the body scrolls sideways').toBeLessThanOrEqual(width + 1);
      expect(layout.detailScrollWidth, 'the detail pane scrolls sideways').toBeLessThanOrEqual(1);

      // Every flow but the lines with no flow is in one tab.
      expect(layout.rowCount).toBe(work.length);

      // A flow that asks comes first, with its holder in the agent column.
      expect(layout.firstId).toBe(ask?.id);
      expect(layout.holderOfFirst).toBe(ask?.holder ?? '');

      // Neutral: the project's own name, nothing of any organisation, and no script error.
      expect(layout.errors).toEqual([]);
      expect(layout.title).toMatch(/^(\[! \d+\] )?Acme Board$/);
      expect(layout.heading).toBe('Acme Board');
      expect(layout.headerText).not.toMatch(NOT_A_DEFAULT);
      expect(layout.storageKeys.length).toBeGreaterThan(0);
      expect(
        layout.storageKeys.filter(
          (key) => !key.startsWith('board:acme:') && !key.startsWith('@app/prefs/board.acme/'),
        ),
      ).toEqual([]);
      expect(layout.logo).toBeNull();

      // The agents of the log are in the agents pane.
      expect(layout.agentsListed.sort()).toEqual([
        'pnt-ardor-1',
        'pnt-ignis-1',
        'pnt-vulcan-1',
        'veni-forge',
      ]);
    });
  }

  test('a logo from the config is shown as an image and takes no script with it', async () => {
    const raw = await BrowserPage.measure<string>({
      html: htmlOf({ data: { ...data, logo: LOGO } }),
      width: 1440,
      dark: false,
      expression: MEASURE,
    });
    const layout: ILayout = JSON.parse(raw);

    expect(layout.logo).toBe(LOGO);
    expect(layout.errors).toEqual([]);
    expect(layout.scrollWidth).toBeLessThanOrEqual(1441);
  });

  test('an empty board says only generic things, in English and in Vietnamese', async () => {
    const raw = await BrowserPage.measure<string>({
      html: htmlOf({ data: { ...sampleData(), flows: [], agents: {}, decisions: {} } }),
      width: 1440,
      dark: false,
      expression: MEASURE_EMPTY,
    });
    const result: { en: string; vi: string; lang: string; errors: string[] } = JSON.parse(raw);

    expect(result.errors).toEqual([]);
    expect(result.en).toContain(
      'No flows yet. Turn on board.events.hooks.use, or write a line with vulcan event add.',
    );
    expect(result.en).not.toMatch(NOT_A_DEFAULT);
    expect(result.lang).toBe('vi');
    expect(result.vi).toContain('board.events.hooks.use');
    expect(result.vi).not.toMatch(NOT_A_DEFAULT);
  });
});
