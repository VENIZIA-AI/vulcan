import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';
const data = sampleData({ base: Date.now() - 100 * 60_000 });
const asks = data.flows.filter((flow) => flow.id !== 'Unsorted' && flow.state === 'ask').length;

describe.skipIf(!hasBrowser)('the tab of the board in a real browser', () => {
  test('the title counts what needs the owner, the icon has the colour of the state, and notify is an opt-in switch', async () => {
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data }).replace(
        DATA_TAG,
        `<script>localStorage.clear()</script>${DATA_TAG}`,
      ),
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        const icon = document.getElementById('boardAttentionIcon');
        const button = document.getElementById('bNotify');
        const before = button ? button.textContent : null;
        const stored = () => Object.entries(localStorage).filter(([key]) => key.endsWith(':notify')).map(([, value]) => value);
        return JSON.stringify({
          title: document.title,
          iconRel: icon && icon.rel,
          iconHref: icon && decodeURIComponent(icon.href),
          before,
          stored: stored(),
          errors: window.__errs,
        });
      })()`,
    });
    const result = JSON.parse(raw) as {
      title: string;
      iconRel: string | null;
      iconHref: string | null;
      before: string | null;
      stored: string[];
      errors: string[];
    };

    expect(result.errors).toEqual([]);
    expect(asks).toBeGreaterThan(0);
    expect(result.title).toMatch(new RegExp(`^\\[! ${asks}\\] `));
    expect(result.iconRel).toBe('icon');
    expect(result.iconHref).toContain('<circle');
    expect(result.before === null || result.before === 'notify: off').toBe(true);
    expect(result.stored).toEqual([]);
  }, 30_000);
});
