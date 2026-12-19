import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

/** A browser test loads the page, waits for it to start and for each click to land: more than the default five seconds. */
const BROWSER_MS = 30_000;

afterAll(() => {
  return BrowserPage.close();
});

const data = {
  ...sampleData(),
  rules: [
    { agent: 'claude', shown: 4, read: 3, readers: 3 },
    { agent: 'omp', shown: 2, read: 1, readers: 1 },
    { agent: 'antigravity', shown: 0, read: 0, readers: 2 },
  ],
};

const lineOf = async (opts: { data: typeof data; width: number }): Promise<string> => {
  return BrowserPage.measure<string>({
    html: BoardTestPage.fresh({ data: opts.data }),
    width: opts.width,
    dark: false,
    expression: `(async () => {
      ${BoardTestPage.READY}
      ${BoardTestPage.SETTLE}
      const line = document.querySelector('#dock .rules');
      return line ? line.textContent : 'none';
    })()`,
  });
};

describe.skipIf(!hasBrowser)('the agents panel line of rules looked up, in a real browser', () => {
  test(
    'shows read over shown per agent, and n/a for the agent with no rules-shown',
    async () => {
      const line = await lineOf({ data, width: 1440 });

      expect(line).toBe('Rules looked up: claude 3/4 (75%) · omp 1/2 (50%) · antigravity n/a');
    },
    BROWSER_MS,
  );

  test(
    'is not drawn for a log with no such line',
    async () => {
      const line = await lineOf({ data: { ...data, rules: [] }, width: 1440 });

      expect(line).toBe('none');
    },
    BROWSER_MS,
  );
});
