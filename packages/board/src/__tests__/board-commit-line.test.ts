import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DATA_TAG = '<script type="application/json"';
const SAMPLE: IBoardData = sampleData({ base: Date.now() - 100 * 60_000 });
const flow = SAMPLE.flows.find(
  (one) => one.id !== 'Unsorted' && one.state === 'doing' && one.events.length > 0,
);
const first = flow?.events[0];

describe.skipIf(!hasBrowser)('a commit line on the board', () => {
  test('says the short sha and the subject; a line with no subject says the short sha alone', async () => {
    if (flow === undefined || first === undefined) {
      throw new Error('the sample day has no running flow with events');
    }

    const data: IBoardData = {
      ...SAMPLE,
      flows: SAMPLE.flows.map((one) =>
        one.id === flow.id
          ? {
              ...one,
              events: [
                ...one.events,
                {
                  ...first,
                  id: 'c-new',
                  action: 'commit',
                  isTitle: false,
                  plumbing: false,
                  summary: '567f875 fix the parser',
                },
                {
                  ...first,
                  id: 'c-old',
                  action: 'commit',
                  isTitle: false,
                  plumbing: false,
                  summary: '89abcde',
                },
              ],
            }
          : one,
      ),
    };
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.html({ data }).replace(
        DATA_TAG,
        `<script>localStorage.clear()</script>${DATA_TAG}`,
      ),
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        document.querySelector('tr.row[data-id="${flow.id}"] .rowbtn').click();
        ${BoardTestPage.SETTLE}
        document.querySelector('#detail .d-all').click();
        ${BoardTestPage.SETTLE}
        return JSON.stringify({
          lines: [...document.querySelectorAll('#detail ul.evs li.el')].map((line) => line.textContent.replace(/\\s+/g, ' ').trim()),
          errors: window.__errs,
        });
      })()`,
    });
    const { lines, errors } = JSON.parse(raw) as { lines: string[]; errors: string[] };

    expect(errors).toEqual([]);
    expect(lines.filter((line) => line.endsWith('567f875 fix the parser'))).toHaveLength(1);
    expect(lines.filter((line) => line.endsWith('89abcde'))).toHaveLength(1);
    expect(lines.some((line) => /commit\s*commit$/.test(line))).toBe(false);
  }, 30_000);
});
