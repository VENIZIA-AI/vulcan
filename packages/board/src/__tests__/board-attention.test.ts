import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { realDayData } from './real-day.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';
const data = sampleData({ base: Date.now() - 100 * 60_000 });
const asks = data.flows.filter((flow) => flow.id !== 'Unsorted' && flow.state === 'ask').length;

/** The busy day where every running flow has an unfinished step, so each goes quiet once the clock is far enough ahead. */
const openDay = () => {
  const day = realDayData();

  return {
    ...day,
    flows: day.flows.map((flow) =>
      flow.state === 'doing' && flow.events.length > 0
        ? { ...flow, steps: [{ text: 'finish the last step', done: false }] }
        : flow,
    ),
  };
};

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
    const result: {
      title: string;
      iconRel: string | null;
      iconHref: string | null;
      before: string | null;
      stored: string[];
      errors: string[];
    } = JSON.parse(raw);

    expect(result.errors).toEqual([]);
    expect(asks).toBeGreaterThan(0);
    expect(result.title).toMatch(new RegExp(`^\\[! ${asks}\\] `));
    expect(result.iconRel).toBe('icon');
    expect(result.iconHref).toContain('<circle');
    expect(result.before).toBe('notify: off');
    expect(result.stored).toEqual([]);
  }, 30_000);

  /** The page with a granted Notification that records its titles, and a clock the test can push forward. */
  const notified = async (opts: {
    hidden: boolean;
  }): Promise<{ before: number; after: number; notes: number; errors: string[] }> => {
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data: openDay() }).replace(
        DATA_TAG,
        `<script>
          localStorage.clear();
          window.__notes = [];
          window.Notification = class { static permission = 'granted'; static requestPermission() { return Promise.resolve('granted'); } constructor(title) { window.__notes.push(title); } };
          const setIntervalOf = window.setInterval.bind(window);
          window.setInterval = (run, ms, ...rest) => setIntervalOf(run, ms === 60000 ? 50 : ms, ...rest);
          const nowOf = Date.now.bind(Date);
          let skew = 0;
          Date.now = () => nowOf() + skew;
          window.__skew = (ms) => { skew = ms; };
        </script>${DATA_TAG}`,
      ),
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        document.getElementById('bNotify').click();
        ${BoardTestPage.SETTLE}
        const rows = () => document.querySelectorAll('#strip li.sc').length;
        const before = rows();
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${opts.hidden} });
        document.dispatchEvent(new Event('visibilitychange'));
        window.__skew(6 * 60 * 60 * 1000);
        await new Promise((resolve) => setTimeout(resolve, 400));
        return JSON.stringify({ before, after: rows(), notes: window.__notes.length, errors: window.__errs });
      })()`,
    });

    return JSON.parse(raw);
  };

  test('a new need notifies only while the tab is hidden', async () => {
    const visible = await notified({ hidden: false });
    const hidden = await notified({ hidden: true });

    expect(visible.errors).toEqual([]);
    expect(visible.after).toBeGreaterThan(visible.before);
    expect(visible.notes).toBe(0);
    expect(hidden.errors).toEqual([]);
    expect(hidden.after).toBeGreaterThan(hidden.before);
    expect(hidden.notes).toBeGreaterThan(0);
  }, 30_000);
});
