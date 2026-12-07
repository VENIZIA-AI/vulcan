import { afterAll, describe, expect, test } from 'bun:test';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { FlowTokens } from '../../../cli/src/events/fold/tokens.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { EventLog } from '../../../cli/src/events/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { line } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const BASE = Date.now() - 60 * 60_000;
const usage = (opts: {
  flow?: string;
  actor: string;
  agent?: string;
  out: number;
  thinking?: number;
}) =>
  EventLog.build({
    type: 'usage',
    summary: 'tokens',
    actor: opts.actor,
    source: 'claude-hook',
    ...(opts.flow === undefined ? {} : { flowId: opts.flow }),
    usage: {
      model: 'claude-sonnet-5-5',
      ...(opts.agent === undefined ? {} : { agent: opts.agent }),
      input: 12,
      output: opts.out,
      cacheRead: 1_234_567,
      cacheWrite: 89,
      ...(opts.thinking === undefined ? {} : { thinking: opts.thinking }),
    },
    mark: { offset: 1 },
    now: BASE + 5 * 60_000,
  });

const data = (): IBoardData => {
  const lines = [
    line({ base: BASE, minute: 1, kind: 'flow', actor: 'lead', flow: 'F-1', summary: 'Sign in' }),
    line({
      base: BASE,
      minute: 2,
      kind: 'commit',
      actor: 'lead',
      flow: 'F-1',
      summary: 'the lock',
    }),
    usage({ flow: 'F-1', actor: 'lead', out: 4210, thinking: 1000 }),
    usage({ flow: 'F-1', actor: 'lead', agent: 'Explore', out: 90 }),
    usage({ actor: 'lead', out: 7 }),
  ];
  const log = FlowFold.fromLog({ events: lines });
  const tokens = log.tokens;
  const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

  return {
    title: 'Acme Board',
    owner: 'Ana',
    key: 'acme',
    shapes: {},
    generatedAt: new Date(BASE + 70 * 60_000).toISOString(),
    since: new Date(BASE - 60_000).toISOString(),
    flows: flows.map((flow) =>
      tokens[flow.id] === undefined ? flow : { ...flow, tokens: tokens[flow.id] },
    ),
    decisions,
    agents: log.agents,
    sources: [],
  };
};

const DATA_TAG = '<script type="application/json"';

/**
 * Opens F-1, reads its tokens block, opens the API fields, then reads the block again in Vietnamese. The language
 * switch draws the page anew, so the flow is opened again after it.
 */
const EXPRESSION = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const out = { errors: window.__errs, missing: [] };
  const click = async (selector) => {
    const node = document.querySelector(selector);
    if (node === null) { out.missing.push(selector); return; }
    node.click();
    ${BoardTestPage.SETTLE}
  };
  const expand = async (selector) => {
    const node = document.querySelector(selector);
    if (node !== null && node.getAttribute('aria-expanded') === 'true') return;
    await click(selector);
  };
  const texts = (root, selector) => [...root.querySelectorAll(selector)].map((node) => node.textContent);
  const block = () => document.querySelector('#detail .d-tokens');
  await click('.row[data-id="F-1"] .rowbtn');
  if (block() === null) { out.missing.push('#detail .d-tokens'); return JSON.stringify(out); }
  out.heading = block().querySelector('h3').textContent;
  out.head = texts(block(), 'thead th');
  out.rows = [...block().querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent));
  out.titles = [...block().querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.getAttribute('title')));
  out.closed = { expanded: block().querySelector('.d-fields').getAttribute('aria-expanded'), fields: block().querySelector('.fields') !== null };
  await expand('#detail .d-fields');
  out.expanded = block().querySelector('.d-fields').getAttribute('aria-expanded');
  out.toggle = block().querySelector('.d-fields').textContent;
  out.note = block().querySelector('.fields .note')?.textContent ?? null;
  out.subs = texts(block(), '.fields .sub');
  out.fields = [...block().querySelectorAll('.fields dl.api')].map((list) => texts(list, 'dt, dd'));
  await click('#bLang');
  for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  ${BoardTestPage.READY}
  await click('.row[data-id="F-1"] .rowbtn');
  if (block() === null) { out.missing.push('#detail .d-tokens in Vietnamese'); return JSON.stringify(out); }
  await expand('#detail .d-fields');
  out.vi = {
    lang: document.documentElement.lang,
    heading: block().querySelector('h3').textContent,
    head: texts(block(), 'thead th'),
    total: block().querySelector('tbody th').textContent,
    toggle: block().querySelector('.d-fields').textContent,
    note: block().querySelector('.fields .note')?.textContent ?? null,
  };
  return JSON.stringify(out);
})()`;

interface IResult {
  errors: string[];
  missing: string[];
  heading: string;
  head: string[];
  rows: string[][];
  titles: (string | null)[][];
  closed: { expanded: string | null; fields: boolean };
  expanded: string | null;
  toggle: string;
  note: string | null;
  subs: string[];
  fields: string[][];
  vi: {
    lang: string;
    heading: string;
    head: string[];
    total: string;
    toggle: string;
    note: string | null;
  };
}

describe('the tokens of a flow in the data', () => {
  test('a flow with no line that reports thinking has none, not zero', () => {
    const tokens = FlowTokens.of({
      events: [usage({ flow: 'F-9', actor: 'lead', out: 5 })],
      unflowed: 'Unsorted',
    });

    expect(tokens['F-9']).not.toHaveProperty('thinking');
    expect(tokens['F-9']).not.toHaveProperty('thinkingOf');
  });

  test('a flow carries its totals, and the lines of no flow are summed apart', () => {
    const found = data();
    const flow = found.flows.find((item) => item.id === 'F-1');

    expect(flow?.tokens).toMatchObject({
      input: 24,
      output: 4300,
      cacheRead: 2_469_134,
      cacheWrite: 178,
      // Only the lines that report thinking count, in both figures.
      thinking: 1000,
      thinkingOf: 4210,
    });
    expect(flow?.tokens?.agents.map((row) => row.name)).toEqual(['lead', 'lead (Explore)']);
    expect(FlowTokens.of({ events: [], unflowed: 'Unsorted' })).toEqual({});
    expect(JSON.stringify(found)).not.toMatch(/price|cost|usd|dollar|money/i);
  });
});

describe.skipIf(!hasBrowser)('the tokens block of the board page, in a real browser', () => {
  /** The browser keeps the storage of earlier pages: it is emptied before the page's scripts read it. */
  const html = BoardTestPage.html({ data: data() }).replace(
    DATA_TAG,
    `<script>localStorage.clear()</script>${DATA_TAG}`,
  );

  for (const dark of [false, true]) {
    test(`${dark ? 'dark' : 'light'}: totals, the agents and the words in both languages, no money`, async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark,
        expression: EXPRESSION,
      });
      const result: IResult = JSON.parse(raw);

      expect(result.errors).toEqual([]);
      expect(result.missing).toEqual([]);
      expect(result.heading).toBe('Tokens');
      expect(result.head).toEqual(['', 'Read', 'Cache', 'Written', 'Thinking']);
      // Short counts in the cells, the exact count in the title: read is input + cache read + cache write.
      expect(result.rows).toEqual([
        ['All agents', '2.5M', '99%', '4k', '1k 23%'],
        ['lead', '1.2M', '99%', '4k', '1k 23%'],
        ['lead (Explore)', '1.2M', '99%', '90', '—'],
      ]);
      expect(result.titles).toEqual([
        [null, '2,469,336', null, '4,300', null],
        [null, '1,234,668', null, '4,210', null],
        [null, '1,234,668', null, '90', null],
      ]);
      expect(result.closed).toEqual({ expanded: 'false', fields: false });
      expect(result.expanded).toBe('true');
      expect(result.toggle).toBe('API fields');
      expect(result.note).toBe('input_tokens counts only the part outside the cache.');
      expect(result.subs).toEqual(['All agents', 'lead', 'lead (Explore)']);
      expect(result.fields[0]).toEqual([
        'input_tokens',
        '24',
        'cache_read_input_tokens',
        '2,469,134',
        'cache_creation_input_tokens',
        '178',
        'output_tokens',
        '4,300',
        'output_tokens_details.thinking_tokens',
        '1,000',
      ]);
      // A row with no line that reports thinking has none, not zero.
      expect(result.fields[2]?.[9]).toBe('—');
      expect(result.vi).toEqual({
        lang: 'vi',
        heading: 'Token',
        head: ['', 'Đọc vào', 'Cache', 'Viết ra', 'Suy nghĩ'],
        total: 'Mọi agent',
        toggle: 'Các trường API',
        note: 'input_tokens chỉ là phần nằm ngoài cache.',
      });
      expect(JSON.stringify(result)).not.toMatch(/price|cost|usd|\$|money/i);
    });
  }
});
