import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BoardFace } from '../ui/components/face.tsx';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { REAL_DAY, realDayData } from './real-day.helper.ts';

const hasBrowser = await BrowserPage.available();

/** A browser test loads the page, waits for it to start and for each click to land: more than the default five seconds. */
const BROWSER_MS = 30_000;

afterAll(() => {
  return BrowserPage.close();
});

/** The page with `data`; the browser keeps what earlier pages stored, so it is cleared before the page starts. */
const pageOf = (opts: { data: IBoardData }): string => {
  return BoardTestPage.fresh(opts);
};

/** In the page: the rows of every tab, by id, with the count each tab shows. */
const TABS = `const tabsOf = async () => {
  const out = {};
  for (const button of document.querySelectorAll('#work [role=tab]')) {
    button.click();
    ${BoardTestPage.SETTLE}
    out[button.dataset.tab] = {
      count: button.querySelector('b').textContent,
      ids: [...document.querySelectorAll('#list tr.row')].map((row) => row.dataset.id),
      text: document.getElementById('list').innerText,
    };
  }
  document.getElementById('tab-running').click();
  ${BoardTestPage.SETTLE}
  return out;
};`;

interface ITab {
  count: string;
  ids: string[];
  text: string;
}

interface IAgentRow {
  text: string;
  state: string;
  now: string;
  counts: string;
}

interface IResult {
  agents: string[];
  agentCount: string;
  summary: string;
  rows: Record<string, IAgentRow>;
  tabs: Record<string, ITab>;
  asks: string[];
  scrollsSideways: boolean;
  errors: string[];
}

const EXPRESSION = `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  ${TABS}
  const text = (node, selector) => node.querySelector(selector).textContent;
  const rows = [...document.querySelectorAll('#dock .arow[data-agent]')];
  return JSON.stringify({
    agents: rows.map((row) => row.dataset.agent),
    agentCount: document.querySelector('#dockAll .num').textContent,
    summary: document.getElementById('sum').textContent,
    rows: Object.fromEntries(rows.map((row) => [row.dataset.agent, {
      text: row.innerText,
      state: row.querySelector('.st').className,
      now: text(row, '.now'),
      counts: text(row, '.x2'),
    }])),
    tabs: await tabsOf(),
    asks: [...document.querySelectorAll('#strip li.sc.ask')].map((need) => need.dataset.flow),
    scrollsSideways: document.documentElement.scrollWidth > window.innerWidth + 1,
    errors: window.__errs,
  });
})()`;

describe.skipIf(!hasBrowser)('a busy multi-agent day, in a real browser', () => {
  const html = pageOf({ data: realDayData() });

  const run = async (): Promise<IResult> => {
    const raw = await BrowserPage.measure<string>({
      html,
      width: 1440,
      dark: false,
      expression: EXPRESSION,
    });
    const result: IResult = JSON.parse(raw);

    return result;
  };

  test(
    'every actor has a row, none is Unsorted work, no marker, nothing sticks out',
    async () => {
      const result = await run();

      expect(result.errors).toEqual([]);
      // Every agent is a row, the one heard from three days ago too; the roster puts its agent first.
      expect([...result.agents].sort()).toEqual([...REAL_DAY.ACTORS]);
      expect(result.agents[0]).toBe('acme-forge');
      expect(result.agentCount).toBe(String(REAL_DAY.ACTORS.length));
      expect(result.summary).toStartWith(`${REAL_DAY.ACTORS.length} agents`);

      const tabViews = Object.values(result.tabs);

      for (const tab of tabViews) {
        expect(tab.ids).not.toContain('Unsorted');
        expect(tab.text).not.toMatch(/no title yet|chưa có tên/);
      }

      expect(result.scrollsSideways).toBe(false);
    },
    BROWSER_MS,
  );

  test(
    'the rows tell the truth: a few unanswered messages, working after the stop, the one that asks, a lane label',
    async () => {
      const { rows } = await run();

      expect(rows['pnt-web-1'].counts).toMatch(/^3 pending\b/);
      expect(rows['pnt-web-1'].state).not.toContain('st-idle');
      expect(rows['acme-late'].state).toContain('st-idle');
      expect(rows['acme-late'].state).not.toContain('st-working');
      expect(rows['acme-forge'].counts).toMatch(/^0 pending\b/);
      expect(rows['pnt-api-1'].text).toContain('under acme-api');
      expect(rows['acme-api'].text).toContain('Backend');
      // Only the agent that asks the owner says so, and its row names the flow it asks in.
      expect(
        Object.entries(rows)
          .filter(([, row]) => {
            return row.state.includes('st-you');
          })
          .map(([name]) => {
            return name;
          }),
      ).toEqual(['acme-web']);
      expect(rows['acme-web'].now).toContain(REAL_DAY.YOU);

      const namedRows = Object.entries(rows);

      for (const [name, row] of namedRows) {
        const count = Number(/^(\d+) pending/.exec(row.counts)?.[1]);

        expect(count, name).toBeLessThanOrEqual(REAL_DAY.UNANSWERED);
      }
    },
    BROWSER_MS,
  );

  test(
    'closed flows are in done and paused, not running: a merge, a deploy, a park; a stale merge is past the week',
    async () => {
      const { tabs, asks, summary } = await run();

      // Running holds the four being done and the one that asks; the ask also waits in the strip.
      expect(tabs['running'].count).toBe('5');
      expect(asks).toEqual([REAL_DAY.YOU]);
      expect(tabs['paused'].count).toBe('1');
      expect(tabs['paused'].ids).toEqual([REAL_DAY.PARKED]);
      expect(tabs['done'].count).toBe('3');
      // Five open and three done this week; the stale one and the lines of no flow are not counted.
      expect(summary).toContain('9 items');
      expect(tabs['done'].ids).toContain(REAL_DAY.DEPLOYED);
      expect(tabs['done'].ids).toContain(REAL_DAY.DONE_OLD);
      expect(tabs['done'].ids).not.toContain(REAL_DAY.DONE_STALE);
    },
    BROWSER_MS,
  );

  test(
    'the lines with no flow show only in the ticker, where they open nothing',
    async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark: false,
        expression: `(async () => {
        localStorage.clear();
        ${BoardTestPage.READY}
        const loose = [...document.querySelectorAll('#tick ul.tl li button')].filter((button) => button.disabled);
        if (loose[0]) { loose[0].click(); ${BoardTestPage.SETTLE} }
        return JSON.stringify({
          loose: loose.map((button) => button.querySelector('.x i').textContent),
          detailHidden: document.getElementById('detail').hidden,
          errors: window.__errs,
        });
      })()`,
      });
      const seen: { loose: string[]; detailHidden: boolean; errors: string[] } = JSON.parse(raw);

      expect(seen.errors).toEqual([]);
      expect(seen.loose.length).toBeGreaterThan(0);

      for (const summary of seen.loose) {
        expect(summary).toMatch(/^(?:ping|housekeeping) \d+$/);
      }

      expect(seen.detailHidden).toBe(true);
    },
    BROWSER_MS,
  );

  test(
    'the mascot of each state: a hoe at work, asleep when idle, a "?" bubble when it asks, a mark when stuck; the detail draws the holder',
    async () => {
      const blockedData = realDayData();

      for (const flow of blockedData.flows) {
        if (flow.id === REAL_DAY.CART) {
          flow.state = 'waiting';
        }
      }

      const raw = await BrowserPage.measure<string>({
        html: pageOf({ data: blockedData }),
        width: 1440,
        dark: false,
        expression: `(async () => {
        localStorage.clear();
        ${BoardTestPage.READY}
        const partsOf = (svg) => ({
          hoe: !!svg.querySelector('.m-hoe'),
          sleep: !!svg.querySelector('.m-sleep'),
          bubble: !!svg.querySelector('.m-bubble'),
          wave: !!svg.querySelector('.m-wave'),
          stuck: !!svg.querySelector('circle[fill="var(--fail)"]'),
          fills: [...svg.querySelectorAll('.m-dig path, .m-lean path, .m-sleep path')].slice(0, 1).map((p) => p.getAttribute('fill')),
        });
        const parts = (name) => partsOf(document.querySelector('#dock .arow[data-agent="' + name + '"] .face svg.bot'));
        const rows = {
          working: parts('acme-forge'),
          idle: parts('acme-api'),
          you: parts('acme-web'),
          blocked: parts('pnt-web-1'),
        };
        const details = [];
        for (const button of document.querySelectorAll('#list tr.row .rowbtn')) {
          button.click();
          ${BoardTestPage.SETTLE}
          const holder = document.querySelector('#dBody .who b').textContent;
          const dock = document.querySelector('#dock .arow[data-agent="' + holder + '"] .face svg.bot');
          details.push({ holder, shown: partsOf(document.querySelector('#dBody .who svg.bot')), dock: dock ? partsOf(dock) : null });
        }
        return JSON.stringify({ rows, details, errors: window.__errs });
      })()`,
      });
      const seen: {
        rows: Record<
          string,
          {
            hoe: boolean;
            sleep: boolean;
            bubble: boolean;
            wave: boolean;
            stuck: boolean;
            fills: string[];
          }
        >;
        details: {
          holder: string;
          shown: { hoe: boolean; sleep: boolean; bubble: boolean; stuck: boolean; fills: string[] };
          dock: { hoe: boolean; sleep: boolean; bubble: boolean; stuck: boolean } | null;
        }[];
        errors: string[];
      } = JSON.parse(raw);

      expect(seen.errors).toEqual([]);
      expect(seen.rows.working).toMatchObject({ hoe: true, sleep: false, bubble: false });
      expect(seen.rows.idle).toMatchObject({ hoe: false, sleep: true, bubble: false });
      expect(seen.rows.you).toMatchObject({ hoe: false, sleep: false, bubble: true, wave: true });
      expect(seen.rows.blocked).toMatchObject({
        hoe: false,
        sleep: false,
        bubble: false,
        stuck: true,
      });
      // An agent's colour is the same wherever it is drawn: in its row and as the holder in the detail.
      expect(seen.rows.working.fills[0]).toBe(BoardFace.colorOf({ name: 'acme-forge' }));
      // The detail draws its holder as the dock does: at work, asleep, asking or stuck, with the same colour.
      expect(seen.details.length).toBeGreaterThan(1);

      for (const one of seen.details) {
        // A holder that is no agent of the board (a person) has no row, and is drawn at work.
        if (one.dock === null) {
          expect(one.shown.hoe, one.holder).toBe(true);
        } else {
          expect(one.shown.hoe, one.holder).toBe(one.dock.hoe);
          expect(one.shown.sleep, one.holder).toBe(one.dock.sleep);
          expect(one.shown.bubble, one.holder).toBe(one.dock.bubble);
          expect(one.shown.stuck, one.holder).toBe(one.dock.stuck);
        }

        // A sleeping mascot is grey; the others have the colour of their name.
        if (one.shown.hoe && one.shown.fills.length > 0) {
          expect(one.shown.fills[0]).toBe(BoardFace.colorOf({ name: one.holder }));
        }
      }

      expect(
        seen.details.some((one) => {
          return one.dock !== null && !one.shown.hoe;
        }),
      ).toBe(true);
    },
    BROWSER_MS,
  );

  test(
    'an agent name never wraps',
    async () => {
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark: false,
        expression: `(async () => {
        localStorage.clear();
        ${BoardTestPage.READY}
        return JSON.stringify([...document.querySelectorAll('#dock .arow .nm b')].map((n) => [n.textContent, n.getBoundingClientRect().height]));
      })()`,
      });
      const heights: [string, number][] = JSON.parse(raw);

      expect(heights).toHaveLength(REAL_DAY.ACTORS.length);

      for (const [name, height] of heights) {
        // One line of text is about 20px high; two lines would be about 40.
        expect(height, name).toBeLessThan(26);
      }
    },
    BROWSER_MS,
  );
});
