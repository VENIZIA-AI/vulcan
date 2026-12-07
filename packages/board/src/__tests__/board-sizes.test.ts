import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { BoardSizesSample } from './board-sizes.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const WIDTH = 1440;
const DATA_TAG = '<script type="application/json"';
/** The browser keeps the storage of earlier pages: it is emptied before the page's scripts read it. */
const html = BoardTestPage.html({
  data: BoardSizesSample.of({ base: Date.now() - 100 * 60_000 }),
}).replace(DATA_TAG, `<script>localStorage.clear()</script>${DATA_TAG}`);

interface IState {
  name: string;
  /** Run in the page to open the state; `click(selector)` waits for the page to redraw. */
  open: string;
  /** Where the controls of this state are, so that a state with none of its own never passes. */
  scope: string;
  /** What must be visible, so that a state that did not open never passes. */
  shows: string[];
}

interface IResult {
  missing: string[];
  small: Record<string, number>;
  spoken: number;
  controls: number;
  errors: string[];
}

const STATES: IState[] = [
  {
    name: 'work table',
    open: `await click('#tab-running');`,
    scope: 'body',
    shows: [
      '#tab-running[aria-selected="true"]',
      '#list tbody tr.row .rowbtn',
      '#list td.sp2 .f',
      '#list td.tk',
      '#list td.pr a',
      '#strip li.sc .t',
      '#tick .tl li button',
    ],
  },
  {
    name: 'flow detail, all events and API fields open',
    open: `await click('.row[data-id="F-1"] .rowbtn'); await click('#detail .d-all'); await click('#detail .d-fields');`,
    scope: '#detail',
    shows: [
      '#detail .c-x',
      '#detail .d-meta .kv',
      '#detail .d-tokens table.tt td[title]',
      '#detail .d-fields[aria-expanded="true"]',
      '#detail .fields dl.api dt',
      '#detail .d-all[aria-expanded="true"]',
      '#detail .evs .lk',
      '#detail .cmds button',
    ],
  },
  {
    name: 'agents, one picked, an agent of two days ago listed',
    open: `await click('#dock .arow[data-agent="pnt-vulcan-1"] .pick');`,
    scope: 'body',
    shows: [
      '#dockAll[aria-pressed="false"]',
      '#dock .arow[data-agent="pnt-vulcan-1"] .pick[aria-pressed="true"]',
      '#dock .arow[data-agent="pnt-old-1"] .pick',
      '#dock .arow .grip',
      '#stripTitle',
    ],
  },
  {
    name: 'Vietnamese',
    open: `await click('#bLang'); for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25)); ${BoardTestPage.READY} await click('.row[data-id="F-1"] .rowbtn');`,
    scope: 'body',
    shows: ['html[lang="vi"] #list tr.row', 'html[lang="vi"] #detail .d-tokens'],
  },
];

/**
 * Every visible text under 13px, on the whole page. The letters of a sleeping mascot are art, and must stay hidden
 * from a screen reader.
 */
const expressionOf = (opts: { state: IState }): string => `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const missing = [];
  const click = async (selector) => {
    const node = document.querySelector(selector);
    if (node === null) { missing.push(selector); return; }
    node.click();
    ${BoardTestPage.SETTLE}
  };
  ${opts.state.open}
  const shown = (node) => {
    if (node.getClientRects().length === 0 || !node.checkVisibility({ visibilityProperty: true })) return false;
    for (let up = node; up !== null; up = up.parentElement) {
      if (getComputedStyle(up).clipPath === 'inset(50%)') return false;
    }
    return true;
  };
  const nameOf = (node) => {
    const own = (one) => one.tagName.toLowerCase() + (one.id ? '#' + one.id : '') + [...one.classList].map((c) => '.' + c).join('');
    return own(node.parentElement) + ' > ' + own(node);
  };
  for (const selector of ${JSON.stringify(opts.state.shows)}) {
    if (![...document.querySelectorAll(selector)].some(shown)) missing.push(selector);
  }
  const small = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts = [...document.querySelectorAll('select, input')];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.textContent.trim() && !['SCRIPT', 'STYLE', 'OPTION'].includes(node.parentElement.tagName)) texts.push(node.parentElement);
  }
  for (const node of texts) {
    if (node.closest('svg[aria-hidden="true"] .m-zz')) continue;
    const size = Number.parseFloat(getComputedStyle(node).fontSize);
    // A size of 0 draws nothing: the words stay for a screen reader.
    if (size > 0 && size < 13 && shown(node)) small.set(nameOf(node), size);
  }
  const loud = [...document.querySelectorAll('.m-zz')].filter((node) => node.closest('[aria-hidden="true"]') === null).length;
  const scope = document.querySelector(${JSON.stringify(opts.state.scope)});
  const controls = scope === null ? 0 : [...scope.querySelectorAll('button, a[href], [role="button"], [role="tab"], select, input')].filter(shown).length;
  return JSON.stringify({ missing, small: Object.fromEntries(small), spoken: loud, controls, errors: window.__errs });
})()`;

describe.skipIf(!hasBrowser)(`the board at ${WIDTH}px, in a real browser`, () => {
  for (const state of STATES) {
    test(`${state.name}: no text under 13px`, async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: WIDTH,
        dark: false,
        expression: expressionOf({ state }),
      });
      const result: IResult = JSON.parse(raw);

      expect(result).toEqual({
        missing: [],
        small: {},
        spoken: 0,
        controls: expect.any(Number),
        errors: [],
      });
      expect(result.controls).toBeGreaterThan(0);
      // A browser run: under a full parallel suite it takes longer than the default five seconds.
    }, 30_000);
  }
});
