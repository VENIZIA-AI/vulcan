import { afterAll, describe, expect, test } from 'bun:test';
import { line } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { BoardTestPage } from './board-page.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => {
  return BrowserPage.close();
});

const BASE = Date.now() - 120 * 60_000;

const ME = 'pnt-vulcan-1';

/** F-1 is named and has plumbing around it, F-2 has no name, F-3 waits on a person, and one flow is plumbing only. */
const data = (): IBoardData => {
  const lines = [
    line({
      base: BASE,
      minute: 1,
      kind: 'flow',
      actor: ME,
      flow: 'F-1',
      summary: 'Bảng việc cho anh',
      why: 'để anh thấy việc nào chờ anh',
    }),
    line({
      base: BASE,
      minute: 2,
      kind: 'commit',
      actor: ME,
      flow: 'F-1',
      summary: 'the lock',
      ref: 'abc1234',
    }),
    line({
      base: BASE,
      minute: 3,
      kind: 'msg-sent',
      actor: ME,
      flow: 'F-1',
      summary: 'status label',
      ref: 'to:veni-forge',
    }),
    line({
      base: BASE,
      minute: 4,
      kind: 'session-stop',
      actor: ME,
      flow: 'F-1',
      summary: 'turn ended',
    }),
    line({
      base: BASE,
      minute: 5,
      kind: 'needs-owner',
      actor: ME,
      flow: 'F-1',
      summary: 'idle_prompt',
    }),
    line({
      base: BASE,
      minute: 6,
      kind: 'commit',
      actor: 'pnt-ignis-1',
      flow: 'F-2',
      summary: 'fix the cache',
      ref: 'def5678',
    }),
    line({
      base: BASE,
      minute: 7,
      kind: 'needs-owner',
      actor: 'pnt-ignis-1',
      flow: 'F-2',
      summary: 'permission_prompt',
    }),
    line({
      base: BASE,
      minute: 8,
      kind: 'flow',
      actor: 'hub-agent',
      flow: 'F-3',
      summary: 'Chọn cách phát hành',
      why: 'cần anh chọn một',
    }),
    line({
      base: BASE,
      minute: 9,
      kind: 'needs-owner',
      actor: 'hub-agent',
      flow: 'F-3',
      summary: 'Which way?',
    }),
    line({ base: BASE, minute: 10, kind: 'session-start', actor: 'worker-9', summary: 'startup' }),
    line({
      base: BASE,
      minute: 11,
      kind: 'subagent-stop',
      actor: 'worker-9',
      summary: 'Explore a1',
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
    sources: ['event log: 11 line(s)'],
  };
};

interface IRow {
  id: string;
  title: string;
  now: string | null;
  mark: string;
  text: string;
}

interface IResult {
  errors: string[];
  missing: string[];
  tabs: Record<string, IRow[]>;
  needs: { flow: string; ask: boolean; text: string }[];
  closed: { heading: string; what: string[][]; expanded: string | null; text: string };
  open: {
    heading: string;
    expanded: string | null;
    label: string;
    text: string;
    lines: number;
    plumbing: number;
  };
  vi: { lang: string; heading: string; labels: string[] };
}

/**
 * Reads the rows of every tab and the needs strip, opens F-1 and reads its panel with the line list closed and open,
 * then the all-events block in Vietnamese. The language switch draws the page anew, so F-1 is opened again after it.
 */
const EXPRESSION = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const out = { errors: window.__errs, missing: [], tabs: {} };
  const click = async (selector) => {
    const node = document.querySelector(selector);
    if (node === null) { out.missing.push(selector); return; }
    node.click();
    ${BoardTestPage.SETTLE}
  };
  const body = () => document.getElementById('dBody');
  const toggle = () => document.querySelector('#dBody .d-all');
  for (const tab of ['running', 'paused', 'todo', 'done']) {
    await click('#tab-' + tab);
    out.tabs[tab] = [...document.querySelectorAll('#list tr.row')].map((row) => ({
      id: row.dataset.id,
      title: row.querySelector('.c-title').textContent,
      now: row.querySelector('.c-now')?.textContent ?? null,
      mark: row.querySelector('td.mk').textContent,
      text: row.textContent,
    }));
  }
  await click('#tab-running');
  out.needs = [...document.querySelectorAll('#strip li.sc')].map((need) => ({
    flow: need.dataset.flow,
    ask: need.classList.contains('ask'),
    text: need.textContent,
  }));
  await click('.row[data-id="F-1"] .rowbtn');
  if (toggle() === null) { out.missing.push('#dBody .d-all'); return JSON.stringify(out); }
  out.closed = {
    heading: document.getElementById('detailTitle').textContent,
    what: [...body().querySelectorAll('.d-what .kv')].map((pair) => [pair.querySelector('.k').textContent, pair.querySelector('.v').textContent]),
    expanded: toggle().getAttribute('aria-expanded'),
    text: body().textContent,
  };
  await click('#dBody .d-all');
  out.open = {
    heading: toggle().closest('section').querySelector('h3').textContent,
    expanded: toggle().getAttribute('aria-expanded'),
    label: toggle().textContent,
    text: body().textContent,
    lines: body().querySelectorAll('.evs .el').length,
    plumbing: body().querySelectorAll('.el.pl').length,
  };
  await click('#bLang');
  for (let i = 0; i < 80 && document.documentElement.lang !== 'vi'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  ${BoardTestPage.READY}
  if (toggle() === null) await click('.row[data-id="F-1"] .rowbtn');
  if (toggle() === null) { out.missing.push('#dBody .d-all in Vietnamese'); return JSON.stringify(out); }
  const labels = [toggle().textContent];
  await click('#dBody .d-all');
  labels.push(toggle().textContent);
  out.vi = {
    lang: document.documentElement.lang,
    heading: toggle().closest('section').querySelector('h3').textContent,
    labels: labels.sort(),
  };
  return JSON.stringify(out);
})()`;

describe.skipIf(!hasBrowser)(
  'the board page: the title of a flow and the agent plumbing, in a real browser',
  () => {
    /** The browser keeps the storage of earlier pages: it is emptied before the page's scripts read it. */
    const html = BoardTestPage.fresh({ data: data() });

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

    const rowsOf = (result: IResult): IRow[] => {
      return Object.values(result.tabs).flat();
    };

    for (const dark of [false, true]) {
      test(`${dark ? 'dark' : 'light'}: plumbing never shows, not as a row, a need or a line, even with all events shown`, async () => {
        const result = await run({ dark });

        expect(result.errors).toEqual([]);
        expect(result.missing).toEqual([]);
        // The three real flows; the plumbing-only lines of worker-9 make no row.
        expect(
          rowsOf(result)
            .map((row) => {
              return row.id;
            })
            .sort(),
        ).toEqual(['F-1', 'F-2', 'F-3']);
        expect(
          rowsOf(result).find((row) => {
            return row.id === 'F-2';
          })?.text,
        ).not.toContain('permission_prompt');
        // A prompt of the agent's tool is no ask of a person.
        expect(
          result.needs.map((need) => {
            return need.flow;
          }),
        ).toEqual(['F-3']);
        expect(JSON.stringify(result.needs)).not.toMatch(/permission_prompt|idle_prompt/);
        expect(result.closed.expanded).toBe('false');
        expect(result.closed.text).not.toContain('turn ended');
        expect(result.closed.text).not.toContain('idle_prompt');
        expect(result.closed.text).not.toContain('agent activity');
        // All events: the lines of the flow, and still no plumbing.
        expect(result.open.expanded).toBe('true');
        expect(result.open.label).toBe('hide');
        expect(result.open.heading).toMatch(/^All events · \d+$/);
        expect(result.open.lines).toBeGreaterThan(0);
        expect(result.open.text).toContain('the lock');
        expect(result.open.plumbing).toBe(0);
        expect(result.open.text).not.toContain('turn ended');
        expect(result.open.text).not.toContain('idle_prompt');
        expect(result.open.text).not.toContain('agent activity');
      });

      test(`${dark ? 'dark' : 'light'}: a flow shows its title and why; one without a title shows its first words and no marker; a person's ask still counts`, async () => {
        const result = await run({ dark });

        const row = (id: string): IRow | undefined => {
          return rowsOf(result).find((entry) => {
            return entry.id === id;
          });
        };

        expect(result.missing).toEqual([]);
        expect(row('F-1')).toMatchObject({ title: 'Bảng việc cho anh' });
        expect(row('F-3')).toMatchObject({ title: 'Chọn cách phát hành' });
        // No name: the first line's words are the title, and nothing says it has none.
        expect(row('F-2')).toMatchObject({ title: 'fix the cache' });
        expect(row('F-2')?.text).not.toMatch(/no title yet|chưa có tên/);
        expect(result.closed.heading).toBe('Bảng việc cho anh');
        // The why is the row's "now" line and the panel's Why.
        expect(row('F-1')?.now).toBe('để anh thấy việc nào chờ anh');
        expect(result.closed.what).toContainEqual(['Why:', 'để anh thấy việc nào chờ anh']);
        // The message label is a line of the flow, not the heading.
        expect(result.open.text).toContain('status label');
        // Only the human ask makes a flow wait on the owner.
        expect(row('F-3')?.mark).toBe('◐');
        expect(
          result.needs.find((need) => {
            return need.flow === 'F-3';
          }),
        ).toMatchObject({ ask: true });
        expect(
          result.needs.find((need) => {
            return need.flow === 'F-3';
          })?.text,
        ).toContain('Which way?');
        expect(row('F-1')?.mark).toBe('');
        expect(row('F-1')?.text).not.toContain('idle_prompt');
      });
    }

    test('Vietnamese: the all-events block and its toggle are translated', async () => {
      const result = await run({ dark: false });

      expect(result.missing).toEqual([]);
      expect(result.vi.lang).toBe('vi');
      expect(result.vi.heading).toMatch(/^Mọi sự kiện · \d+$/);
      expect(result.vi.labels).toEqual(['hiện', 'ẩn'].sort());
    });
  },
);
