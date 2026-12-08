import { afterAll, describe, expect, test } from 'bun:test';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { line } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';

const hasBrowser = await BrowserPage.available();
/** A browser test loads the page, waits for it to start and for each click to land: more than the default five seconds. */
const BROWSER_MS = 30_000;

afterAll(() => BrowserPage.close());

const BASE = Date.now() - 120 * 60_000;
const ME = 'agent-a-1';
const CONTEXT =
  'The board shows a flow as a title and little else. This adds what the flow is and what is left, so a reader needs no other page. The fold is done; the page and the docs are left.';

/** Text that would run, or break the page, if it were put in as markup. */
const HOSTILE = '</script><img src=x onerror="window.__pwn=1"><b id=pwn>bold</b>';

/** F-1 has a title, a context, a next step and five lines of work; F-2 has only a flow line. */
const data = (): IBoardData => {
  const lines = [
    line({
      base: BASE,
      minute: 1,
      kind: 'flow',
      actor: ME,
      flow: 'F-1',
      summary: 'Show the context of a flow',
      why: 'an owner reads one pane and understands',
      context: CONTEXT,
      next: 'agent-a-1 opens the pull request',
    }),
    line({
      base: BASE,
      minute: 2,
      kind: 'commit',
      actor: ME,
      flow: 'F-1',
      summary: 'first',
      ref: 'a1',
    }),
    line({
      base: BASE,
      minute: 3,
      kind: 'commit',
      actor: ME,
      flow: 'F-1',
      summary: 'second',
      ref: 'a2',
    }),
    line({
      base: BASE,
      minute: 4,
      kind: 'msg-sent',
      actor: ME,
      flow: 'F-1',
      summary: 'status label',
      ref: 'to:agent-b-1',
    }),
    line({
      base: BASE,
      minute: 5,
      kind: 'session-stop',
      actor: ME,
      flow: 'F-1',
      summary: 'turn ended',
    }),
    line({
      base: BASE,
      minute: 6,
      kind: 'commit',
      actor: ME,
      flow: 'F-1',
      summary: 'third',
      ref: 'a3',
    }),
    line({
      base: BASE,
      minute: 7,
      kind: 'flow',
      actor: 'agent-b-1',
      flow: 'F-2',
      summary: 'Only a title so far',
      context: 'Nothing has started.',
      next: 'agent-b-1 starts the design',
    }),
    // A received line that names a recipient: it still has a sender, not a recipient.
    line({
      base: BASE,
      minute: 3,
      kind: 'msg-received',
      actor: ME,
      flow: 'F-1',
      summary: 'stray',
      ref: 'to:agent-b-1',
    }),
    line({
      base: BASE,
      minute: 7,
      kind: 'msg-received',
      actor: ME,
      flow: 'F-1',
      summary: 'reply',
      ref: 'from:agent-b-1',
    }),
    line({
      base: BASE,
      minute: 10,
      kind: 'flow',
      actor: 'agent-b-1',
      flow: 'F-5',
      summary: 'Text that is not markup',
      context: HOSTILE,
      next: HOSTILE,
    }),
    line({
      base: BASE,
      minute: 8,
      kind: 'flow',
      actor: 'agent-b-1',
      flow: 'F-3',
      summary: 'Only a title and a reason',
      why: 'the reason of the third flow',
    }),
    line({
      base: BASE,
      minute: 9,
      kind: 'flow',
      actor: 'agent-b-1',
      flow: 'F-4',
      summary: 'Only a bare title',
    }),
  ];
  const log = FlowFold.fromLog({ events: lines });
  const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

  return {
    title: 'Acme Board',
    owner: 'Ana',
    key: 'acme',
    shapes: {},
    generatedAt: new Date(BASE + 130 * 60_000).toISOString(),
    since: new Date(BASE - 60_000).toISOString(),
    flows,
    decisions,
    agents: log.agents,
    sources: ['event log: 7 line(s)'],
  };
};

interface IPane {
  heading: string;
  context: string | null;
  meta: string;
  state: string | null;
  said: string | null;
  step: string | null;
  milestones: string[];
  noWork: string | null;
  text: string;
  allText: string;
  overflow: boolean;
}

interface IRow {
  title: string;
  badge: string | null;
  now: string | null;
}

interface IResult {
  pending: string;
  hostile: {
    context: string | null;
    now: string | null;
    images: number;
    bold: number;
    ran: boolean;
  };
  rows: Record<string, IRow>;
  one: IPane;
  two: IPane;
  vi: { one: IPane; rows: Record<string, IRow>; lang: string; listText: string };
  errors: string[];
}

const EXPRESSION = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const out = { errors: window.__errs };
  const text = (selector) => (document.querySelector(selector) ? document.querySelector(selector).textContent : null);
  const tabs = () => [...document.querySelectorAll('#work [role=tab]')];
  const open = async (id) => {
    for (const tab of tabs()) {
      const button = document.querySelector('#list tr.row[data-id="' + id + '"] .rowbtn');
      if (button) { button.click(); ${BoardTestPage.SETTLE} return; }
      tab.click();
      ${BoardTestPage.SETTLE}
    }
    document.querySelector('#list tr.row[data-id="' + id + '"] .rowbtn').click();
    ${BoardTestPage.SETTLE}
  };
  const pane = async (id) => {
    await open(id);
    const result = {
      heading: text('#dBody h2'),
      context: text('#dBody .d-what p'),
      meta: text('#dBody .d-meta'),
      state: text('#dBody .d-state b'),
      said: text('#dBody .d-state small'),
      step: text('#dBody .d-state span'),
      milestones: [...document.querySelectorAll('#dBody .d-u')].map((u) => u.textContent),
      noWork: text('#dBody .d-empty'),
      text: document.getElementById('dBody').textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
    document.querySelector('#dBody .d-all').click();
    ${BoardTestPage.SETTLE}
    result.allText = document.getElementById('dBody').textContent;
    document.querySelector('#dBody .d-all').click();
    ${BoardTestPage.SETTLE}
    return result;
  };
  const rowsOf = async () => {
    const rows = {};
    for (const tab of tabs()) {
      tab.click();
      ${BoardTestPage.SETTLE}
      for (const row of document.querySelectorAll('#list tr.row')) {
        rows[row.dataset.id] = {
          title: row.querySelector('.c-title').textContent,
          badge: row.querySelector('td.sp2 .f') ? row.querySelector('td.sp2 .f').textContent : null,
          now: row.querySelector('.c-now') ? row.querySelector('.c-now').textContent : null,
        };
      }
    }
    return rows;
  };
  if (document.documentElement.lang !== 'en') { document.getElementById('bLang').click(); ${BoardTestPage.SETTLE} }
  out.rows = await rowsOf();
  out.one = await pane('F-1');
  out.two = await pane('F-2');
  await open('F-5');
  out.hostile = {
    context: text('#dBody .d-what p'),
    now: text('#list tr.row[data-id="F-5"] .c-now'),
    images: document.querySelectorAll('#dBody img, #list img').length,
    bold: document.querySelectorAll('#pwn').length,
    ran: window.__pwn !== undefined,
  };
  out.pending = text('#dock .arow[data-agent="agent-a-1"] .x2');
  document.getElementById('bLang').click();
  ${BoardTestPage.SETTLE}
  out.vi = { one: await pane('F-1'), rows: await rowsOf(), lang: document.documentElement.lang, listText: document.getElementById('list').textContent };
  document.getElementById('bLang').click();
  ${BoardTestPage.SETTLE}
  return JSON.stringify(out);
})()`;

describe.skipIf(!hasBrowser)(
  'the detail of a flow in the panel: what it is, how far, how it went',
  () => {
    // The browser keeps what earlier pages stored: it is cleared before the page starts.
    const html = BoardTestPage.html({ data: data() }).replace(
      '<script type="application/json"',
      '<script>localStorage.clear()</script><script type="application/json"',
    );

    const run = async (opts: { dark: boolean }): Promise<IResult> => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark: opts.dark,
        expression: EXPRESSION,
      });
      const result: IResult = JSON.parse(raw);

      return result;
    };

    for (const dark of [false, true]) {
      test(
        `${dark ? 'dark' : 'light'}: the title, the state, what it is, and nothing sticks out`,
        async () => {
          const { one, errors } = await run({ dark });

          expect(errors).toEqual([]);
          expect(one.heading).toBe('Show the context of a flow');
          expect(one.context).toBe(CONTEXT);
          expect(one.meta).toContain('F-1');
          expect(one.state).toBe('Doing');
          expect(one.said).toBe('guessed from the lines');
          // No step list: no current step is named.
          expect(one.step).toBeNull();
          expect(one.overflow).toBe(false);
        },
        BROWSER_MS,
      );
    }

    test(
      'a row says what is happening now: the next step, else the reason, else nothing; and where the flow is',
      async () => {
        const { rows } = await run({ dark: false });

        expect(rows['F-1']).toMatchObject({
          badge: '—',
          now: 'agent-a-1 opens the pull request',
        });
        expect(rows['F-2']).toEqual({
          title: 'Only a title so far',
          badge: 'No work yet',
          now: 'agent-b-1 starts the design',
        });
        expect(rows['F-3']).toMatchObject({
          badge: 'No work yet',
          now: 'the reason of the third flow',
        });
        expect(rows['F-4']).toMatchObject({
          title: 'Only a bare title',
          badge: 'No work yet',
          now: null,
        });
      },
      BROWSER_MS,
    );

    test(
      'a flow with only a flow line says no work is logged, and its state is a guess',
      async () => {
        const { two } = await run({ dark: false });

        expect(two.heading).toBe('Only a title so far');
        expect(two.context).toBe('Nothing has started.');
        expect(two.noWork).toBe('No work logged yet');
        expect(two.state).toBe('Doing');
        expect(two.said).toBe('guessed from the lines');
        expect(two.text).not.toContain('Proposal');
      },
      BROWSER_MS,
    );

    test(
      'the milestones are the way it went, newest first; the lines of work are behind All events, with no plumbing and no tool tag',
      async () => {
        const { one } = await run({ dark: false });

        expect(one.milestones).toHaveLength(1);
        expect(one.milestones[0]).toContain('Opened');
        expect(one.text).not.toContain('status label');
        expect(one.allText).toContain('status label');
        expect(one.allText).not.toContain('turn ended');
        expect(one.allText).not.toMatch(/\bcli\b/);
        // A received line that names a recipient has a sender, not a recipient: one arrow, and the sender's line.
        expect(one.allText.match(/→ agent-b-1/g)).toHaveLength(1);
        expect(one.allText).toContain('agent-a-1 ← agent-b-1');
      },
      BROWSER_MS,
    );

    test(
      'the agent row counts the messages to it after its last sent one, never undefined',
      async () => {
        const { pending } = await run({ dark: false });

        // It sent "status label" before the reply came, so the reply is the only one it has not answered.
        expect(pending).toMatch(/^1 pending · /);
        expect(pending).not.toContain('undefined');
      },
      BROWSER_MS,
    );

    test(
      'context and next are text: markup in them neither runs nor becomes elements',
      async () => {
        const { hostile, errors } = await run({ dark: false });

        expect(errors).toEqual([]);
        expect(hostile.context).toBe(HOSTILE);
        expect(hostile.now).toBe(HOSTILE);
        expect(hostile.images).toBe(0);
        expect(hostile.bold).toBe(0);
        expect(hostile.ran).toBe(false);
      },
      BROWSER_MS,
    );

    test(
      'Vietnamese: the labels and the badges are translated, none is a key',
      async () => {
        const { vi } = await run({ dark: false });

        expect(vi.lang).toBe('vi');
        expect(vi.one.text).toContain('Đây là gì');
        expect(vi.one.text).toContain('Diễn biến');
        expect(vi.rows['F-2'].badge).toBe('Chưa có việc');
        expect(vi.rows['F-2'].now).toBe('agent-b-1 starts the design');

        for (const text of [vi.one.text, vi.one.allText, vi.listText]) {
          expect(text).not.toMatch(/\b(?:ag|ci|col|dt|fl|it|ms|nw|pn|sp|st|tk)\.[a-z]/);
        }
      },
      BROWSER_MS,
    );
  },
);
