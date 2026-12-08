import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const DAY = 24 * 60 * 60 * 1000;
const AGENT = 'pnt-ignis-1';

/** The local calendar day `offset` days from now, as YYYY-MM-DD. */
const dayOf = (offset: number): string => {
  const date = new Date(Date.now() + offset * DAY);
  const pad = (value: number): string => String(value).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const page = (): { html: string; ids: string[] } => {
  const data = sampleData({ base: Date.now() - 100 * 60_000 });
  const work = data.flows.filter((flow) => flow.id !== 'Unsorted');
  const ids = work.map((flow) => flow.id);

  Object.assign(work[0], { due: dayOf(-1) });
  Object.assign(work[1], { due: dayOf(2) });
  Object.assign(work[2], { due: dayOf(30) });

  return {
    html: BoardTestPage.html({ data }).replace(
      '<script type="application/json"',
      '<script>localStorage.clear()</script><script type="application/json"',
    ),
    ids,
  };
};

interface IPanes {
  due: Record<string, { text: string; tone: string }>;
  closedAtStart: boolean;
  total: number;
  afterAgent: { shown: number; picked: string[]; all: string | null; closed: boolean };
  afterAgainAgent: { shown: number; picked: string[] };
  afterAll: { shown: number; all: string | null };
  afterFlow: { closed: boolean; title: string };
  afterX: boolean;
  afterEsc: boolean;
  errors: string[];
}

const EXPRESSION = (ids: string[]): string => `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const settle = async () => { ${BoardTestPage.SETTLE} };
  const detail = document.getElementById('detail');
  const open = () => !detail.hidden && getComputedStyle(detail).display !== 'none';
  const rows = () => document.querySelectorAll('#list tr.row').length;
  const picked = () => [...document.querySelectorAll('#dock .arow .pick[aria-pressed="true"]')].map((one) => one.closest('.arow').dataset.agent);
  const pick = async () => { document.querySelector('#dock .arow[data-agent="${AGENT}"] .pick').click(); await settle(); };
  const openFlow = async (id) => {
    for (const tab of ['running', 'paused', 'todo', 'done']) {
      document.getElementById('tab-' + tab).click();
      await settle();
      const row = document.querySelector('#list tr.row[data-id="' + id + '"] .rowbtn');
      if (row) { row.click(); await settle(); return; }
    }
  };
  const out = { errors: window.__errs, due: {}, closedAtStart: !open() };
  for (const id of ${JSON.stringify(ids)}) {
    await openFlow(id);
    const due = [...document.querySelectorAll('#dBody .kv')].find((kv) => kv.querySelector('.k').textContent === 'Due');
    const value = due && due.querySelector('.v span');
    if (value) out.due[id] = { text: value.textContent, tone: value.className };
  }
  document.querySelector('#detail .c-x').click();
  document.getElementById('tab-running').click();
  await settle();
  out.total = rows();
  await pick();
  out.afterAgent = { shown: rows(), picked: picked(), all: document.getElementById('dockAll').getAttribute('aria-pressed'), closed: !open() };
  await pick();
  out.afterAgainAgent = { shown: rows(), picked: picked() };
  await pick();
  document.getElementById('dockAll').click();
  await settle();
  out.afterAll = { shown: rows(), all: document.getElementById('dockAll').getAttribute('aria-pressed') };
  document.querySelector('#list tr.row .rowbtn').click();
  await settle();
  out.afterFlow = { closed: !open(), title: document.querySelector('#dBody h2').textContent };
  document.querySelector('#detail .c-x').click();
  await settle();
  out.afterX = !open();
  document.querySelector('#list tr.row .rowbtn').click();
  await settle();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await settle();
  out.afterEsc = !open();
  return JSON.stringify(out);
})()`;

describe.skipIf(!hasBrowser)('the panes: due days, picking an agent, closing the detail', () => {
  const { html, ids } = page();

  const run = async (): Promise<IPanes> => {
    const raw = await BrowserPage.measure<string>({
      html,
      width: 1440,
      dark: false,
      expression: EXPRESSION(ids.slice(0, 3)),
    });
    const result: IPanes = JSON.parse(raw);

    return result;
  };

  test('a due day inside two days is an alert, a far one is quiet, an overdue one says so', async () => {
    const result = await run();
    const [overdue = '', near = '', far = ''] = ids;

    expect(result.errors).toEqual([]);
    expect(result.due[overdue]?.text).toContain(dayOf(-1));
    expect(result.due[overdue]?.text).toContain('overdue 1');
    expect(result.due[overdue]?.tone).toBe('bad');
    expect(result.due[near]?.text).toMatch(/· 2 days? left$/);
    expect(result.due[near]?.tone).toBe('bad');
    expect(result.due[far]?.text).toMatch(/· 30 days? left$/);
    expect(result.due[far]?.tone).toBe('dim');
  });

  test('the detail is closed until a flow is picked; an agent narrows the list without opening it, and a second press or the agents button undoes it', async () => {
    const result = await run();

    expect(result.closedAtStart).toBe(true);
    expect(result.afterAgent.shown).toBeLessThan(result.total);
    expect(result.afterAgent.shown).toBeGreaterThan(0);
    expect(result.afterAgent.picked).toEqual([AGENT]);
    expect(result.afterAgent.all).toBe('false');
    expect(result.afterAgent.closed).toBe(true);
    expect(result.afterAgainAgent).toEqual({ shown: result.total, picked: [] });
    expect(result.afterAll).toEqual({ shown: result.total, all: 'true' });
  });

  test('a flow opens the detail; the cross and Escape close it', async () => {
    const result = await run();

    expect(result.afterFlow.closed).toBe(false);
    expect(result.afterFlow.title.length).toBeGreaterThan(0);
    expect(result.afterX).toBe(true);
    expect(result.afterEsc).toBe(true);
  });
});
