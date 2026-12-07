import { afterAll, describe, expect, test } from 'bun:test';
import { BoardPage } from '../page/page.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardSizesSample } from './board-sizes.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const PHONE = 390;
const html = BoardPage.render({
  data: BoardSizesSample.of({ base: Date.now() - 100 * 60_000 }),
}).replace(
  '<script type="application/json"',
  `<script>localStorage.clear();window.__errs=[];addEventListener("error",(e)=>__errs.push(e.message))</script><script type="application/json"`,
);

interface IState {
  name: string;
  /** Run in the page to open the state; `click(selector)` waits for the page to redraw. */
  open: string;
  /** Where the controls of this state are: what an open panel covers is checked in another state. */
  scope: string;
  /** What must be visible, so that a state that did not open never passes. */
  shows: string[];
}

const EXPAND = `for (const group of document.querySelectorAll('.c-gh[aria-expanded="false"]')) { group.click(); await wait(); }`;

const STATES: IState[] = [
  { name: 'cards', open: EXPAND, scope: 'body', shows: ['.c-card.row', '.since', '.c-tg'] },
  {
    name: 'phone menu',
    open: `await click('.ib.more');`,
    scope: '.bar',
    shows: ['.bar.menu-open #bKeys'],
  },
  {
    name: 'keys',
    open: `await click('.ib.more'); await click('#bKeys');`,
    scope: '.bar',
    shows: ['#keys dl'],
  },
  {
    name: 'filter sheet',
    open: `await click('.f-btn'); await click('.stale-pill');`,
    scope: '.c-tools.open',
    shows: ['.c-tools.open select', '.c-tools.open .btn-text'],
  },
  {
    name: 'filtered, sheet closed',
    open: `await click('.f-btn'); await click('.stale-pill'); await click('.sheet-head .btn-text');`,
    scope: 'body',
    shows: ['.f-btn.on b'],
  },
  {
    name: 'compact',
    open: `await click('[data-view="compact"]'); ${EXPAND}`,
    scope: 'body',
    shows: ['.c-line', '.c-loose'],
  },
  {
    name: 'table',
    open: `await click('[data-view="table"]');`,
    scope: 'body',
    shows: ['.t-work th button'],
  },
  {
    name: 'flow detail',
    open: `await click('.c-card[data-id="F-1"]'); await click('.d-all'); await click('.d-fields summary');`,
    scope: '#detail',
    shows: ['.c-x', '.d-tokens small', '.d-fields[open] dt', '.ev .lk'],
  },
  {
    name: 'unsorted detail',
    open: `await click('#groups .c-loose');`,
    scope: '#detail',
    shows: ['.c-x', '#dBody .ev'],
  },
  {
    name: 'agent detail, own pull request',
    open: `await click('[data-agent="pnt-vulcan-1"]');`,
    scope: '#detail',
    shows: ['.d-agent .btn.chip', '.d-list a'],
  },
  {
    name: 'agent detail, not replied',
    open: `await click('[data-agent="veni-forge"]');`,
    scope: '#detail',
    shows: ['.d-agent .d-note'],
  },
  {
    name: 'agents compact, earlier open',
    open: `await click('.c-tg'); await click('#dock .c-loose');`,
    scope: 'body',
    shows: ['.c-compact', '[data-agent="pnt-old-1"]'],
  },
  {
    name: 'Vietnamese',
    open: `await click('#bLang'); ${EXPAND}`,
    scope: 'body',
    shows: ['html[lang="vi"] .c-card.row'],
  },
];

/**
 * Every visible text under 13px, and every visible control whose hit area is under 44px: how far from its middle a
 * touch still lands on it, across and down, so a padding or a pseudo-element counts and an overlapping neighbour
 * takes away. The letters of a sleeping mascot are art, and must stay hidden from a screen reader.
 */
const expressionOf = (state: IState): string => `(async () => {
  const wait = () => new Promise((resolve) => setTimeout(resolve, 80));
  const missing = [];
  const click = async (selector) => {
    const node = document.querySelector(selector);
    if (node === null) { missing.push(selector); return; }
    node.click();
    await wait();
  };
  ${state.open}
  await wait();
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
  for (const selector of ${JSON.stringify(state.shows)}) {
    if (![...document.querySelectorAll(selector)].some(shown)) missing.push(selector);
  }
  const small = new Map();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts = [...document.querySelectorAll('select')];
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
  const targets = new Map();
  let controls = 0;
  const scope = document.querySelector(${JSON.stringify(state.scope)});
  for (const node of scope === null ? [] : scope.querySelectorAll('button, a[href], [role="button"], summary, select')) {
    if (!shown(node)) continue;
    controls += 1;
    // A table heading goes to the right edge: in the middle it would sit under the columns that stay at the left.
    node.scrollIntoView({ block: 'center', inline: node.closest('th') === null ? 'center' : 'end' });
    const box = node.getClientRects()[0];
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const hits = (dx, dy) => {
      const found = document.elementFromPoint(x + dx, y + dy);
      return found !== null && node.contains(found);
    };
    const reach = (sx, sy) => {
      let far = 0;
      while (far < 30 && hits(sx * (far + 0.25), sy * (far + 0.25))) far += 0.25;
      return far;
    };
    if (!hits(0, 0)) { targets.set(nameOf(node), 'covered'); continue; }
    const width = reach(-1, 0) + reach(1, 0);
    const height = reach(0, -1) + reach(0, 1);
    // Each side is read in steps of 0.25px and falls short by less than one step.
    if (width < 43.5 || height < 43.5) targets.set(nameOf(node), Math.round(width) + 'x' + Math.round(height));
  }
  return JSON.stringify({
    missing,
    small: Object.fromEntries(small),
    targets: Object.fromEntries(targets),
    spoken: loud,
    controls,
    errors: window.__errs,
  });
})()`;

describe.skipIf(!hasBrowser)(`the board on a phone, ${PHONE}px, in a real browser`, () => {
  for (const state of STATES) {
    test(`${state.name}: no text under 13px and no control under 44px`, async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: PHONE,
        dark: false,
        expression: expressionOf(state),
      });
      const result: Record<string, unknown> & { controls: number } = JSON.parse(raw);

      expect(result).toEqual({
        missing: [],
        small: {},
        targets: {},
        spoken: 0,
        controls: expect.any(Number),
        errors: [],
      });
      // The keys panel has no control of its own: the bar above it is what is checked there.
      expect(result.controls).toBeGreaterThan(0);
    }, 30_000);
  }
});
