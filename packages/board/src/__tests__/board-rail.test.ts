import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { BoardSizesSample } from './board-sizes.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';
const data: IBoardData = BoardSizesSample.of({ base: Date.now() - 100 * 60_000 });

interface IRail {
  start: { expanded: string | null; width: number };
  folded: {
    expanded: string | null;
    width: number;
    names: string[];
    sizes: number[];
    sideways: number;
    label: string | null;
  };
  filtered: { pressed: string | null; rows: number };
  stored: string[];
  unfolded: { expanded: string | null; width: number };
  byKey: { folded: boolean; back: boolean };
  reset: { expanded: string | null; stored: string[] };
  errors: string[];
}

const run = async (opts: { width: number; dark: boolean; vietnamese: boolean }): Promise<IRail> => {
  const raw = await BrowserPage.measure<string>({
    html: BoardTestPage.html({ data }).replace(
      DATA_TAG,
      `<script>localStorage.clear()</script>${DATA_TAG}`,
    ),
    width: opts.width,
    dark: opts.dark,
    expression: `(async () => {
      ${BoardTestPage.READY}
      if (${opts.vietnamese}) {
        document.getElementById('bLang').click();
        for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
        ${BoardTestPage.READY}
      }
      ${BoardTestPage.SETTLE}
      const dock = () => document.getElementById('dock');
      const fold = () => document.getElementById('dockFold');
      const state = () => ({ expanded: fold().getAttribute('aria-expanded'), width: Math.round(dock().getBoundingClientRect().width) });
      const stored = () => Object.entries(localStorage).filter(([key]) => key.endsWith(':rail')).map(([, value]) => value);
      const out = { start: state() };
      if (fold().getAttribute('aria-expanded') === 'true') {
        fold().click();
        ${BoardTestPage.SETTLE}
      }
      const picks = [...document.querySelectorAll('#dock .pick')];
      out.folded = {
        ...state(),
        names: picks.map((pick) => pick.getAttribute('aria-label')),
        sizes: picks.map((pick) => Math.min(pick.getBoundingClientRect().width, pick.getBoundingClientRect().height)),
        sideways: document.documentElement.scrollWidth - window.innerWidth,
        label: fold().getAttribute('aria-label'),
      };
      const before = document.querySelectorAll('#list tr.row').length;
      picks[0].click();
      ${BoardTestPage.SETTLE}
      out.filtered = { pressed: document.querySelector('#dock .pick').getAttribute('aria-pressed'), rows: document.querySelectorAll('#list tr.row').length - before };
      picks[0].click();
      ${BoardTestPage.SETTLE}
      out.stored = stored();
      fold().click();
      ${BoardTestPage.SETTLE}
      out.unfolded = state();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      ${BoardTestPage.SETTLE}
      const byKey = fold().getAttribute('aria-expanded') === 'false';
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      ${BoardTestPage.SETTLE}
      out.byKey = { folded: byKey, back: fold().getAttribute('aria-expanded') === 'true' };
      fold().click();
      ${BoardTestPage.SETTLE}
      document.getElementById('bReset').click();
      ${BoardTestPage.SETTLE}
      out.reset = { expanded: fold().getAttribute('aria-expanded'), stored: stored() };
      out.errors = window.__errs;
      return JSON.stringify(out);
    })()`,
  });

  return JSON.parse(raw);
};

describe.skipIf(!hasBrowser)('the agents pane folds to a rail', () => {
  for (const [width, dark, vietnamese] of [
    [1440, false, false],
    [1440, true, false],
    [1280, false, true],
    [1280, true, true],
  ] as const) {
    test(`${width}, ${dark ? 'dark' : 'light'}, ${vietnamese ? 'vi' : 'en'}: a button, a key and the reset fold and unfold it, and a mark still picks an agent`, async () => {
      const result = await run({ width, dark, vietnamese });

      expect(result.errors).toEqual([]);
      expect(result.start.expanded).toBe('true');
      expect(result.start.width).toBeGreaterThan(200);
      expect(result.folded.expanded).toBe('false');
      expect(result.folded.width).toBe(56);
      expect(result.folded.names.length).toBe(5);
      expect(
        result.folded.names.every((name) => typeof name === 'string' && name.includes(',')),
      ).toBe(true);
      expect(result.folded.sizes.every((size) => size >= 24)).toBe(true);
      expect(result.folded.sideways).toBeLessThanOrEqual(0);
      expect(result.folded.label).toBe(
        vietnamese ? 'Mở rộng danh sách agent' : 'Unfold the agents',
      );
      expect(result.filtered.pressed).toBe('true');
      expect(result.filtered.rows).toBeLessThan(0);
      expect(result.stored).toEqual(['on']);
      expect(result.unfolded).toEqual(result.start);
      expect(result.byKey).toEqual({ folded: true, back: true });
      expect(result.reset.expanded).toBe('true');
      expect(result.reset.stored).toEqual([]);
    }, 30_000);
  }

  test('390: the agents are a strip above the work, with no fold button, and the whole page fits', async () => {
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data }).replace(
        DATA_TAG,
        `<script>localStorage.clear()</script>${DATA_TAG}`,
      ),
      width: 390,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        ${BoardTestPage.SETTLE}
        const dock = document.getElementById('dock').getBoundingClientRect();
        const list = document.getElementById('list').getBoundingClientRect();
        return JSON.stringify({
          foldShown: document.getElementById('dockFold').getClientRects().length > 0,
          dockWidth: Math.round(dock.width),
          stacked: dock.bottom <= list.top + 1,
          sideways: document.documentElement.scrollWidth - window.innerWidth,
        });
      })()`,
    });

    expect(JSON.parse(raw)).toEqual({
      foldShown: false,
      dockWidth: 390,
      stacked: true,
      sideways: 0,
    });
  }, 30_000);
});
