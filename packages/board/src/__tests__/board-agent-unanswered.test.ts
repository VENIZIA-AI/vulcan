import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { REAL_DAY, realDayData } from './real-day.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';

/** The busy day as it stood three days ago: every agent has been quiet since, so each is idle. */
const idleData = (): IBoardData => realDayData({ now: Date.now() - 3 * 24 * 60 * 60 * 1000 });

describe.skipIf(!hasBrowser)('an idle agent with messages it has not answered', () => {
  test('says how many, and the pending count opens who wrote, when and what', async () => {
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data: idleData() }).replace(
        DATA_TAG,
        `<script>localStorage.clear()</script>${DATA_TAG}`,
      ),
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        const row = document.querySelector('#dock .arow[data-agent="pnt-web-1"]');
        const state = row.querySelector('.st');
        const before = { text: (row.querySelector('.un') || { textContent: '' }).textContent, cls: state.className, listed: !!row.querySelector('.pendl'), button: row.querySelector('.pend .tgl').textContent, label: row.querySelector('.pend .tgl').getAttribute('aria-label') };
        const button = row.querySelector('.pend .tgl');
        const expandedBefore = button.getAttribute('aria-expanded');
        button.click();
        ${BoardTestPage.SETTLE}
        return JSON.stringify({
          before,
          expandedBefore,
          expandedAfter: button.getAttribute('aria-expanded'),
          items: [...row.querySelectorAll('.pendl li')].map((li) => [...li.children].map((cell) => cell.textContent)),
          other: !!document.querySelector('#dock .arow[data-agent="acme-forge"] .un'),
          errors: window.__errs,
        });
      })()`,
    });
    const result = JSON.parse(raw) as {
      before: { text: string; cls: string; listed: boolean; button: string; label: string };
      expandedBefore: string;
      expandedAfter: string;
      items: string[][];
      other: boolean;
      errors: string[];
    };

    expect(result.errors).toEqual([]);
    expect(result.before.cls).toContain('st-idle');
    expect(result.before.button).toBe('show');
    expect(result.before.label).toContain('pending');
    expect(result.before.text).toContain(`${REAL_DAY.UNANSWERED} unanswered`);
    expect(result.before.listed).toBe(false);
    expect(result.expandedBefore).toBe('false');
    expect(result.expandedAfter).toBe('true');
    expect(result.items).toHaveLength(REAL_DAY.UNANSWERED);

    for (const [from, time, words] of result.items) {
      expect(from).toBe('acme-forge');
      expect(time).toMatch(/\d/);
      expect(words.length).toBeGreaterThan(0);
    }

    expect(result.other).toBe(false);
  }, 30_000);
});
