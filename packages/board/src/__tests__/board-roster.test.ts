import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();
/** A browser test loads the page, waits for it to start and for each click to land: more than the default five seconds. */
const BROWSER_MS = 30_000;

afterAll(() => BrowserPage.close());

interface IDock {
  rows: { agent: string; text: string }[];
  count: string;
  summary: string;
  errors: string[];
}

/** Runs in the page: the agent rows of the sidebar, its count and the header summary. */
const MEASURE_DOCK = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  return JSON.stringify({
    rows: [...document.querySelectorAll('#dock .arow[data-agent]')].map((row) => ({ agent: row.dataset.agent, text: row.innerText })),
    count: document.querySelector('#dockAll .num').textContent,
    summary: document.getElementById('sum').textContent,
    errors: window.__errs,
  });
})()`;

/** The page with `data`; the browser keeps what earlier pages stored (an agent order too), so it is cleared before the page starts. */
const pageOf = (opts: { data: IBoardData }): string =>
  BoardTestPage.html(opts).replace(
    '<script type="application/json"',
    '<script>localStorage.clear()</script><script type="application/json"',
  );

const dataWith = (opts: Partial<IBoardData>): IBoardData => ({
  ...sampleData({ base: Date.now() - 100 * 60_000 }),
  ...opts,
});

const measure = async (data: IBoardData): Promise<IDock> => {
  const raw = await BrowserPage.measure<string>({
    html: pageOf({ data }),
    width: 1440,
    dark: false,
    expression: MEASURE_DOCK,
  });
  const dock: IDock = JSON.parse(raw);

  return dock;
};

const ALL = ['pnt-ardor-1', 'pnt-ignis-1', 'pnt-vulcan-1', 'veni-forge'];

describe.skipIf(!hasBrowser)(
  'the agents sidebar with a roster and lanes, in a real browser',
  () => {
    test(
      'no roster: every agent of the log has a row, by name',
      async () => {
        const dock = await measure(dataWith({}));

        expect(dock.rows.map((row) => row.agent)).toEqual(ALL);
        expect(dock.count).toBe('4');
        expect(dock.summary).toStartWith('4 agents');
        expect(dock.errors).toEqual([]);
      },
      BROWSER_MS,
    );

    test(
      'a roster hides nobody: it only puts the listed agents first',
      async () => {
        const dock = await measure(dataWith({ roster: ['veni-forge', 'pnt-vulcan-1'] }));

        expect(dock.rows.map((row) => row.agent)).toEqual([
          'veni-forge',
          'pnt-vulcan-1',
          'pnt-ardor-1',
          'pnt-ignis-1',
        ]);
        expect(dock.count).toBe('4');
        expect(dock.errors).toEqual([]);
      },
      BROWSER_MS,
    );

    test(
      'a lane hides nobody either: the helper keeps its row and says whom it works under',
      async () => {
        const dock = await measure(
          dataWith({
            roster: ['veni-forge', 'pnt-vulcan-1'],
            lanes: { 'pnt-ignis-1': 'pnt-vulcan-1', 'pnt-ardor-1': 'veni-forge' },
          }),
        );
        const byAgent = Object.fromEntries(dock.rows.map((row) => [row.agent, row.text]));

        expect(Object.keys(byAgent).sort()).toEqual(ALL);
        expect(byAgent['pnt-ignis-1']).toContain('under pnt-vulcan-1');
        expect(byAgent['pnt-ardor-1']).toContain('under veni-forge');
        expect(byAgent['pnt-vulcan-1']).not.toContain('under');
        expect(dock.count).toBe('4');
        expect(dock.errors).toEqual([]);
      },
      BROWSER_MS,
    );

    test(
      'a flow held by a helper shows the helper as its holder, and its lines keep the helper name',
      async () => {
        const raw = await BrowserPage.measure<string>({
          html: pageOf({ data: dataWith({ lanes: { 'pnt-ignis-1': 'pnt-vulcan-1' } }) }),
          width: 1440,
          dark: false,
          expression: `(async () => {
        localStorage.clear();
        ${BoardTestPage.READY}
        const holders = [];
        let opened = null;
        for (const tab of document.querySelectorAll('#work [role=tab]')) {
          tab.click();
          ${BoardTestPage.SETTLE}
          for (const row of document.querySelectorAll('#list tr.row')) {
            const holder = row.querySelector('td.ag').textContent;
            holders.push(holder);
            if (opened === null && holder === 'pnt-ignis-1') {
              opened = row.dataset.id;
              row.querySelector('.rowbtn').click();
              ${BoardTestPage.SETTLE}
            }
          }
        }
        document.querySelector('#dBody .d-all').click();
        ${BoardTestPage.SETTLE}
        return JSON.stringify({
          holders,
          opened,
          detailHolder: document.querySelector('#dBody .who b').textContent,
          who: [...document.querySelectorAll('#dBody .evs .who b')].map((b) => b.textContent),
          errors: window.__errs,
        });
      })()`,
        });
        const seen: {
          holders: string[];
          opened: string | null;
          detailHolder: string;
          who: string[];
          errors: string[];
        } = JSON.parse(raw);

        expect(seen.holders).toContain('pnt-ignis-1');
        expect(seen.opened).not.toBeNull();
        expect(seen.detailHolder).toBe('pnt-ignis-1');
        // The lane maps the helper to its lead for the agents list only: the lines still name who wrote them.
        expect(seen.who).toContain('pnt-ignis-1');
        expect(seen.who).not.toContain('undefined');
        expect(seen.errors).toEqual([]);
      },
      BROWSER_MS,
    );

    test(
      'the viewer reorders the agents with the keyboard; the order is kept, and reset goes back to the roster',
      async () => {
        const raw = await BrowserPage.measure<string>({
          html: pageOf({ data: dataWith({ roster: ['veni-forge', 'pnt-vulcan-1'] }) }),
          width: 1440,
          dark: false,
          expression: `(async () => {
        localStorage.clear();
        ${BoardTestPage.READY}
        const order = () => [...document.querySelectorAll('#dock .arow[data-agent]')].map((row) => row.dataset.agent);
        const press = async (key) => {
          document.querySelector('#dock .arow[data-agent="pnt-ignis-1"] .grip').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
          ${BoardTestPage.SETTLE}
        };
        await press(' ');
        await press('ArrowUp');
        await press('ArrowUp');
        await press(' ');
        const moved = { order: order(), stored: localStorage.getItem('board:acme:order') };
        document.getElementById('bReset').click();
        ${BoardTestPage.SETTLE}
        return JSON.stringify({ moved, reset: { order: order(), stored: localStorage.getItem('board:acme:order') }, errors: window.__errs });
      })()`,
        });
        const seen: {
          moved: { order: string[]; stored: string | null };
          reset: { order: string[]; stored: string | null };
          errors: string[];
        } = JSON.parse(raw);
        const moved = ['veni-forge', 'pnt-ignis-1', 'pnt-vulcan-1', 'pnt-ardor-1'];
        const stored: string[] = JSON.parse(seen.moved.stored ?? '[]');

        expect(seen.errors).toEqual([]);
        expect(seen.moved.order).toEqual(moved);
        expect(stored).toEqual(moved);
        expect(seen.reset.order).toEqual([
          'veni-forge',
          'pnt-vulcan-1',
          'pnt-ardor-1',
          'pnt-ignis-1',
        ]);
        expect(seen.reset.stored).toBeNull();
      },
      BROWSER_MS,
    );
  },
);
