import { afterAll, describe, expect, test } from 'bun:test';
import { BoardPage } from '../page/page.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const data = sampleData({ base: Date.now() - 100 * 60_000 });
const RUNNING = data.flows.filter(
  (flow) => flow.state === 'doing' && flow.id !== 'Unsorted',
).length;
const html = BoardPage.render({ data }).replace(
  '<script type="application/json"',
  '<script>window.__errs=[];addEventListener("error",(e)=>__errs.push(e.message))</script><script type="application/json"',
);
const WAIT = 'const wait = () => new Promise((resolve) => setTimeout(resolve, 80));';

const run = async <TResult>(opts: { expression: string; width?: number }): Promise<TResult> => {
  const raw = await BrowserPage.measure<string>({
    html,
    width: opts.width ?? 1440,
    dark: false,
    expression: opts.expression,
  });

  return JSON.parse(raw);
};

describe.skipIf(!hasBrowser)('the work items as cards, compact lines or a table', () => {
  test('the view is kept per viewer: compact after a reload, and c switches compact and cards', async () => {
    await run({ expression: `(() => { localStorage.clear(); return '{}'; })()` });

    const first = await run<{
      pressed: string;
      lines: number;
      cards: number;
      stored: string | null;
    }>({
      expression: `(async () => {
        ${WAIT}
        document.querySelector('[data-view="compact"]').click();
        await wait();
        document.querySelectorAll('.c-gh[aria-expanded="false"]').forEach((button) => button.click());
        await wait();
        return JSON.stringify({
          pressed: document.querySelector('[data-view][aria-pressed="true"]').dataset.view,
          lines: document.querySelectorAll('#groups .c-line').length,
          cards: document.querySelectorAll('#groups .c-card').length,
          stored: localStorage.getItem('board:acme:view'),
        });
      })()`,
    });
    const reloaded = await run<{
      pressed: string;
      afterKey: string;
      afterKeyAgain: string;
      errors: string[];
    }>({
      expression: `(async () => {
        ${WAIT}
        const pressed = document.querySelector('[data-view][aria-pressed="true"]').dataset.view;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }));
        await wait();
        const afterKey = document.querySelector('[data-view][aria-pressed="true"]').dataset.view;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }));
        await wait();
        const afterKeyAgain = document.querySelector('[data-view][aria-pressed="true"]').dataset.view;
        localStorage.clear();
        return JSON.stringify({ pressed, afterKey, afterKeyAgain, errors: window.__errs });
      })()`,
    });

    expect(first).toEqual({ pressed: 'compact', lines: 5, cards: 0, stored: 'compact' });
    expect(reloaded).toEqual({
      pressed: 'compact',
      afterKey: 'cards',
      afterKeyAgain: 'compact',
      errors: [],
    });
  });

  test('the flow details: the long summaries of "All events" wrap in the full width and the text of a row ends above the next row', async () => {
    const flow = data.flows.find((one) => one.id !== 'Unsorted' && one.events.length > 0);
    const first = flow?.events[0];

    if (flow === undefined || first === undefined) {
      throw new Error('the sample day has no flow with events');
    }

    const summary = `Rà soát từng bảng adoption của IGNIS trong backend và ghi lại mọi chỗ còn dùng đường cũ ${'src/very/long/path/'.repeat(4)}`;
    const long = {
      ...data,
      flows: [
        {
          ...flow,
          title: 'Backend dùng hết IGNIS (bảng adoption IGNIS)',
          events: Array.from({ length: 30 }, (_, index) => ({
            ...first,
            id: `long-${index}`,
            isTitle: index === 0,
            summary: `${summary}${index}`,
          })),
        },
      ],
    };
    const raw = await BrowserPage.measure<string>({
      html: BoardPage.render({ data: long }),
      width: 1440,
      dark: false,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.querySelector('[data-id="${flow.id}"]').click();
        await wait();
        document.querySelector('button.d-all').click();
        await wait();
        const nodes = [...document.querySelectorAll('li.ev')];
        const rows = nodes.map((row) => row.getBoundingClientRect());
        const textBottom = (row) => {
          const range = document.createRange();

          range.selectNodeContents(row.children[1].children[1]);

          return range.getBoundingClientRect().bottom;
        };
        const texts = nodes.map((row) => row.children[1].children[1].getBoundingClientRect());
        localStorage.clear();
        return JSON.stringify({
          count: rows.length,
          spilling: nodes.filter((row) => row.scrollHeight > row.clientHeight + 1).length,
          colliding: nodes.filter((row, index) => index < nodes.length - 1 && textBottom(row) > rows[index + 1].top + 0.5).length,
          narrowest: Math.min(...texts.map((box) => box.width)),
          shortest: Math.min(...texts.map((box) => box.height)),
        });
      })()`,
    });
    const result: {
      count: number;
      spilling: number;
      colliding: number;
      narrowest: number;
      shortest: number;
    } = JSON.parse(raw);

    expect(result.count).toBe(30);
    expect(result.colliding).toBe(0);
    expect(result.spilling).toBe(0);
    expect(result.narrowest).toBeGreaterThan(200);
    expect(result.shortest).toBeGreaterThan(30);
  });

  test('the table: the code column fits the whole id, three digits or a long key, with the id as title, and a long current step leaves the columns fixed', async () => {
    const longIds = ['VULZ-ACME-140', 'VULZ-ACME-175', 'VULZ-VULCAN-1234'];
    const wide = {
      ...data,
      flows: data.flows.slice(0, longIds.length).map((flow, index) => ({
        ...flow,
        id: longIds[index] ?? flow.id,
      })),
    };
    const raw = await BrowserPage.measure<string>({
      html: BoardPage.render({ data: wide }),
      width: 1440,
      dark: false,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.querySelector('[data-view="table"]').click();
        await wait();
        const cells = [...document.querySelectorAll('.t-work td.c-id')];
        const step = document.querySelector('.t-work th:nth-child(5)');
        const before = step.getBoundingClientRect().width;
        document.querySelector('.t-work tbody tr td:nth-child(5)').append(' a-current-step-much-longer-than-its-column-can-show');
        await wait();
        const stepKept = step.getBoundingClientRect().width === before;
        localStorage.clear();
        return JSON.stringify({ stepKept, cells: cells.map((cell) => ({
          text: cell.textContent,
          title: cell.title,
          clipped: cell.scrollWidth > cell.clientWidth,
        })) });
      })()`,
    });
    const {
      cells,
      stepKept,
    }: {
      cells: { text: string; title: string; clipped: boolean }[];
      stepKept: boolean;
    } = JSON.parse(raw);

    expect(cells.length).toBe(longIds.length);
    expect(stepKept).toBe(true);

    for (const cell of cells) {
      expect(longIds).toContain(cell.text);
      expect(cell.title).toBe(cell.text);
      expect(cell.clipped).toBe(false);
    }
  });

  for (const width of [960, 1280, 1720, 2560]) {
    for (const dark of [false, true]) {
      test(`the table at ${width} px, ${dark ? 'dark' : 'light'}: the title has room, and below 1280 px the table scrolls sideways with Order and Code staying`, async () => {
        const raw = await BrowserPage.measure<string>({
          html: BoardPage.render({ data }),
          width,
          dark,
          expression: `(async () => {
          localStorage.clear();
          ${WAIT}
          document.querySelector('[data-view="table"]').click();
          await wait();
          const table = document.querySelector('.t-work');
          let scroller = table.parentElement;
          while (scroller.scrollWidth <= scroller.clientWidth && scroller.parentElement) scroller = scroller.parentElement;
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          const read = () => ({
            order: Math.round(box('.t-work tbody tr td:nth-child(1)').left),
            code: Math.round(box('.t-work tbody tr td:nth-child(2)').left),
            title: Math.round(box('.t-work tbody tr td:nth-child(3)').left),
          });
          const before = read();
          scroller.scrollLeft = 200;
          await wait();
          const after = read();
          const moved = scroller.scrollLeft;
          const out = { before, after, moved, titleWidth: box('.t-work tbody tr td:nth-child(3)').width, titles: [...document.querySelectorAll('.t-title span:first-child')].every((span) => span.title === span.textContent) };
          localStorage.clear();
          return JSON.stringify(out);
        })()`,
        });
        const result: {
          before: { order: number; code: number; title: number };
          after: { order: number; code: number; title: number };
          moved: number;
          titleWidth: number;
          titles: boolean;
        } = JSON.parse(raw);

        expect(result.titleWidth).toBeGreaterThanOrEqual(240);
        expect(result.titles).toBe(true);
        expect(result.after.order).toBe(result.before.order);
        expect(result.after.code).toBe(result.before.code);
        expect(result.after.title).toBe(result.before.title - result.moved);

        // From 1280 px the table fits its pane; a narrower window keeps the title wide and scrolls.
        if (width < 1280) {
          expect(result.moved).toBeGreaterThan(0);
        } else {
          expect(result.moved).toBe(0);
        }
      });
    }
  }

  for (const width of [1280, 1720, 2560]) {
    test(`the compact view at ${width} px: nothing overlaps, every title shows and the list does not scroll sideways`, async () => {
      const long = {
        ...data,
        flows: data.flows.map((flow) => ({ ...flow, id: `VULZ-VULCAN-${flow.id.slice(2)}00` })),
      };
      const raw = await BrowserPage.measure<string>({
        html: BoardPage.render({ data: long }),
        width,
        dark: false,
        expression: `(async () => {
          localStorage.clear();
          ${WAIT}
          document.querySelector('[data-view="compact"]').click();
          await wait();
          // The detail open, as when a person reads a flow: a drawer over the list, which keeps its width.
          document.querySelector('.c-line').click();
          await wait();
          const shown = (el) => el.offsetParent !== null;
          const rows = [...document.querySelectorAll('.c-line')].filter(shown);
          // A holder too long for its line is cut: it never pushes the time onto a third one.
          rows[0].querySelector('.who').append(' a-holder-name-much-longer-than-its-line-can-show');
          await wait();
          const bad = [];
          for (const row of rows) {
            const outer = row.getBoundingClientRect();
            const parts = [...row.children].filter((el) => shown(el) && el.getBoundingClientRect().width > 0);
            for (const [at, one] of parts.entries()) {
              const a = one.getBoundingClientRect();
              if (a.right > outer.right + 1 || (one.scrollWidth > one.clientWidth + 1 && !one.classList.contains('c-lt') && !one.classList.contains('who'))) bad.push('spills ' + one.className);
              for (const other of parts.slice(at + 1)) {
                const b = other.getBoundingClientRect();
                if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) bad.push('overlap ' + one.className + ' / ' + other.className);
              }
            }
          }
          const narrow = getComputedStyle(rows[0]).display === 'flex';
          const lines = rows.map((row) => {
            const mid = (selector) => { const r = row.querySelector(selector).getBoundingClientRect(); return r.top + r.height / 2; };
            return { mark: mid('.sm'), title: mid('.c-lt'), code: mid('.c-id'), ago: mid('.c-ago') };
          });
          // Narrow: the marker with the title on the first line, the code with the rest on the second.
          const misplaced = narrow ? lines.filter((l) => !(Math.abs(l.mark - l.title) < 5 && l.code > l.title + 8 && Math.abs(l.ago - l.code) < 5)).length : 0;
          const list = document.querySelector('.c-line').closest('.c-scroll');
          const out = { narrow, misplaced, rows: rows.length, bad: [...new Set(bad)], titles: Math.min(...rows.map((row) => row.querySelector('.c-lt').getBoundingClientRect().width)), sideways: list.scrollWidth - list.clientWidth };
          localStorage.clear();
          return JSON.stringify(out);
        })()`,
      });
      const result: {
        narrow: boolean;
        misplaced: number;
        rows: number;
        bad: string[];
        titles: number;
        sideways: number;
      } = JSON.parse(raw);

      expect(result.narrow).toBe(false);
      expect(result.misplaced).toBe(0);

      expect(result.rows).toBeGreaterThan(0);
      expect(result.bad).toEqual([]);
      expect(result.titles).toBeGreaterThanOrEqual(160);
      expect(result.sideways).toBeLessThanOrEqual(0);
    });
  }

  test('the table: seven columns in order, a header click sorts with aria-sort, and j moves through its rows', async () => {
    const result = await run<{
      headers: string[];
      rows: number;
      before: string | null;
      asc: { sort: string | null; ids: string[] };
      desc: { sort: string | null; ids: string[] };
      picked: string;
      title: string;
      errors: string[];
    }>({
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.querySelector('[data-view="table"]').click();
        await wait();
        const header = () => document.querySelector('th:has([data-column="code"])');
        const ids = () => [...document.querySelectorAll('tbody tr.row')].map((row) => row.dataset.id);
        const out = {
          headers: [...document.querySelectorAll('.t-work th')].map((th) => th.textContent),
          rows: ids().length,
          before: header().getAttribute('aria-sort'),
        };
        document.querySelector('[data-column="code"]').click();
        await wait();
        out.asc = { sort: header().getAttribute('aria-sort'), ids: ids() };
        document.querySelector('[data-column="code"]').click();
        await wait();
        out.desc = { sort: header().getAttribute('aria-sort'), ids: ids() };
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
        await wait();
        out.picked = document.activeElement.dataset.id;
        out.title = document.querySelector('#dBody h2').textContent;
        out.errors = window.__errs;
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });

    expect(result.errors).toEqual([]);
    expect(result.headers).toEqual([
      'Order',
      'Code',
      'Title',
      'State',
      'Current step',
      'Steps',
      'PR · CI',
    ]);
    expect(result.rows).toBe(5);
    expect(result.before).toBeNull();
    expect(result.asc.sort).toBe('ascending');
    expect(result.desc.sort).toBe('descending');
    expect(result.asc.ids).toEqual(
      [...result.asc.ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    );
    expect(result.desc.ids).toEqual([...result.asc.ids].reverse());
    expect(result.picked).toBe(result.desc.ids[0]);
    expect(result.title.length).toBeGreaterThan(0);
  });

  test('at 1280 px the table does not scroll sideways, and the details drawer opens over it without moving it; Esc and a press outside close it', async () => {
    const result = await run<Record<string, unknown>>({
      width: 1280,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.querySelector('[data-view="table"]').click();
        await wait();
        const table = document.querySelector('.t-work');
        const wrap = document.querySelector('.t-wrap');
        const before = table.getBoundingClientRect().width;
        const out = {
          pageSideways: document.documentElement.scrollWidth > window.innerWidth + 1,
          tableSideways: wrap.scrollWidth > wrap.clientWidth + 1,
        };
        const row = document.querySelector('tbody tr.row');
        row.focus();
        row.click();
        await wait();
        const detail = document.getElementById('detail');
        out.open = !detail.hidden;
        const other = document.querySelectorAll('tbody tr.row')[1];
        other.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        other.click();
        await wait();
        out.keptByRow = !detail.hidden;
        out.drawerWidth = Math.round(detail.getBoundingClientRect().width);
        out.kept = table.getBoundingClientRect().width === before;
        out.stateTitle = document.querySelector('tbody tr.row .state').title;
        out.oneLine = [...document.querySelectorAll('tbody .state')].every((badge) => badge.getBoundingClientRect().height <= 24);
        detail.querySelector('.c-x').focus();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await wait();
        out.afterEsc = detail.hidden;
        out.focusBack = document.activeElement === row;
        document.querySelector('tbody tr.row').click();
        await wait();
        out.reopened = !document.getElementById('detail').hidden;
        document.querySelector('header.bar').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await wait();
        out.afterOutside = document.getElementById('detail').hidden;
        out.errors = window.__errs;
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });

    expect(result).toEqual({
      pageSideways: false,
      tableSideways: false,
      open: true,
      keptByRow: true,
      drawerWidth: 440,
      kept: true,
      stateTitle: expect.stringContaining('Holder: '),
      oneLine: true,
      afterEsc: true,
      focusBack: true,
      reopened: true,
      afterOutside: true,
      errors: [],
    });
  });

  test('the new-since chip names the new lines by entry type, label then number', async () => {
    await run({
      expression: `(() => { localStorage.setItem('board:acme:lastSeen', '2000-01-01T00:00:00.000Z'); return '{}'; })()`,
    });

    const result = await run<{ text: string }>({
      expression: `(() => {
        const text = document.getElementById('bSeen').innerText.replace(/\\s+/g, ' ').trim();
        localStorage.clear();
        return JSON.stringify({ text });
      })()`,
    });

    expect(result.text).toMatch(
      /^(Flows|Notes|Decisions|Comments|Other) \d+( · (Notes|Decisions|Comments|Other) \d+)* new since \d\d:\d\d$/,
    );
  });

  test('the filters narrow every view the same way, and clear again', async () => {
    const result = await run<{
      all: number;
      running: number;
      tableRunning: number;
      cleared: number;
      count: string;
    }>({
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.querySelectorAll('.c-gh[aria-expanded="false"]').forEach((button) => button.click());
        await wait();
        const all = document.querySelectorAll('#groups .row').length;
        const select = [...document.querySelectorAll('.c-field')].find((field) => /State/.test(field.textContent)).querySelector('select');
        select.value = 'doing';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        await wait();
        const running = document.querySelectorAll('#groups .row').length;
        const count = document.getElementById('flowN').textContent;
        document.querySelector('[data-view="table"]').click();
        await wait();
        const tableRunning = document.querySelectorAll('tbody tr.row').length;
        [...document.querySelectorAll('.c-tools button')].find((button) => /Clear/.test(button.textContent)).click();
        await wait();
        const cleared = document.querySelectorAll('tbody tr.row').length;
        localStorage.clear();
        return JSON.stringify({ all, running, tableRunning, cleared, count });
      })()`,
    });

    expect(result.all).toBe(5);
    expect(RUNNING).toBeGreaterThan(1);
    expect(result.running).toBe(RUNNING);
    expect(result.count).toBe(String(RUNNING));
    expect(result.tableRunning).toBe(RUNNING);
    expect(result.cleared).toBe(5);
  });

  test('390px: one bar line with the secondary controls in a menu, and the filters in one button that opens a sheet', async () => {
    const result = await run<{
      barHeight: number;
      toolsShown: boolean;
      menuShown: boolean;
      pillsShown: boolean;
      sheetShown: boolean;
      sheetBottom: number;
      innerHeight: number;
      states: string[];
      errors: string[];
    }>({
      width: 390,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        const shown = (node) => node !== null && getComputedStyle(node).display !== 'none';
        const tools = document.querySelector('.bar .tools');
        const out = { barHeight: document.querySelector('header.bar').getBoundingClientRect().height, toolsShown: shown(tools) };
        document.querySelector('.ib.more').click();
        await wait();
        out.menuShown = shown(tools);
        document.querySelector('.ib.more').click();
        await wait();
        out.pillsShown = shown(document.querySelector('.c-tools'));
        document.querySelector('.f-btn').click();
        await wait();
        const sheet = document.querySelector('.c-tools');
        out.sheetShown = shown(sheet);
        out.sheetBottom = Math.round(sheet.getBoundingClientRect().bottom);
        out.innerHeight = innerHeight;
        document.querySelector('.scrim').click();
        await wait();
        out.states = [...document.querySelectorAll('#groups .c-gh .sm')].map((mark) => mark.getAttribute('class'));
        out.errors = window.__errs;
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });

    expect(result.errors).toEqual([]);
    expect(result.barHeight).toBeLessThanOrEqual(56);
    expect(result.toolsShown).toBe(false);
    expect(result.menuShown).toBe(true);
    expect(result.pillsShown).toBe(false);
    expect(result.sheetShown).toBe(true);
    expect(result.sheetBottom).toBe(result.innerHeight);
    expect(result.states).toEqual([
      'sm s-ask',
      'sm s-doing',
      'sm s-waiting',
      'sm s-todo',
      'sm s-done',
    ]);
    // The day has no dropped flow, and an empty group of them is not drawn.
  });

  test('the table sort is kept: across a reload, a switch of view and an empty list; a third click goes back to the default', async () => {
    await run({ expression: `(() => { localStorage.clear(); return '{}'; })()` });

    const first = await run<{ sort: string | null; stored: string | null; selectedAttr: number }>({
      expression: `(async () => {
        ${WAIT}
        document.querySelector('[data-view="table"]').click();
        await wait();
        document.querySelector('[data-column="code"]').click();
        await wait();
        document.querySelector('tbody tr.row').click();
        await wait();
        return JSON.stringify({
          sort: document.querySelector('th:has([data-column="code"])').getAttribute('aria-sort'),
          stored: localStorage.getItem('board:acme:sort'),
          selectedAttr: document.querySelectorAll('tbody tr[aria-selected]').length,
        });
      })()`,
    });
    const after = await run<{
      reloaded: string | null;
      afterViews: string | null;
      afterEmpty: string | null;
      third: string | null;
      stored: string | null;
    }>({
      expression: `(async () => {
        ${WAIT}
        const sortOf = () => document.querySelector('th:has([data-column="code"])')?.getAttribute('aria-sort') ?? null;
        const out = { reloaded: sortOf() };
        document.querySelector('[data-view="cards"]').click();
        await wait();
        document.querySelector('[data-view="table"]').click();
        await wait();
        out.afterViews = sortOf();
        const stale = document.querySelector('.stale-pill');
        stale.click();
        await wait();
        const state = [...document.querySelectorAll('.c-field')].find((field) => /State/.test(field.textContent)).querySelector('select');
        state.value = 'waiting';
        state.dispatchEvent(new Event('change', { bubbles: true }));
        await wait();
        [...document.querySelectorAll('.c-tools button')].find((button) => /Clear/.test(button.textContent)).click();
        await wait();
        out.afterEmpty = sortOf();
        document.querySelector('[data-column="code"]').click();
        await wait();
        document.querySelector('[data-column="code"]').click();
        await wait();
        out.third = sortOf();
        out.stored = localStorage.getItem('board:acme:sort');
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });

    expect(first).toEqual({ sort: 'ascending', stored: 'code:asc', selectedAttr: 0 });
    expect(after).toEqual({
      reloaded: 'ascending',
      afterViews: 'ascending',
      afterEmpty: 'ascending',
      third: null,
      stored: 'default',
    });
  });

  test('390px: Esc closes the menu and the filter sheet and gives the focus back; the sheet takes the focus and keeps Tab inside', async () => {
    const result = await run<Record<string, unknown>>({
      width: 390,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        const shown = (node) => getComputedStyle(node).display !== 'none';
        const esc = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const tab = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        const out = {};
        const more = document.querySelector('.ib.more');
        more.click();
        await wait();
        out.menuFocus = document.querySelector('.bar .tools').contains(document.activeElement);
        esc();
        await wait();
        out.menuClosed = !shown(document.querySelector('.bar .tools'));
        out.menuFocusBack = document.activeElement === more;
        more.click();
        await wait();
        document.getElementById('bLang').click();
        await wait();
        out.menuClosedOnChoice = !shown(document.querySelector('.bar .tools'));
        document.getElementById('bLang').click();
        await wait();
        document.querySelector('#groups .row').click();
        await wait();
        const button = document.querySelector('.f-btn');
        button.click();
        await wait();
        const sheet = document.querySelector('.c-tools');
        out.role = sheet.getAttribute('role');
        out.modal = sheet.getAttribute('aria-modal');
        out.sheetFocus = sheet.contains(document.activeElement);
        const controls = [...sheet.querySelectorAll('button, select')].filter((node) => node.offsetParent !== null);
        controls.at(-1).focus();
        tab();
        await wait();
        out.tabWraps = document.activeElement === controls[0];
        esc();
        await wait();
        out.sheetClosed = !shown(sheet);
        out.sheetFocusBack = document.activeElement === button;
        out.detailStillOpen = !document.getElementById('detail').hidden;
        out.errors = window.__errs;
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });

    expect(result).toEqual({
      menuFocus: true,
      menuClosed: true,
      menuFocusBack: true,
      menuClosedOnChoice: true,
      role: 'dialog',
      modal: 'true',
      sheetFocus: true,
      tabWraps: true,
      sheetClosed: true,
      sheetFocusBack: true,
      detailStillOpen: true,
      errors: [],
    });
  });

  test('700px: the filter panel closes on a press outside it', async () => {
    const result = await run<{ opened: boolean; closed: boolean; modal: string | null }>({
      width: 700,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        const sheet = document.querySelector('.c-tools');
        document.querySelector('.f-btn').click();
        await wait();
        const opened = getComputedStyle(sheet).display !== 'none';
        const modal = sheet.getAttribute('aria-modal');
        document.querySelector('#groups').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await wait();
        return JSON.stringify({ opened, modal, closed: getComputedStyle(sheet).display === 'none' });
      })()`,
    });

    expect(result).toEqual({ opened: true, modal: null, closed: true });
  });

  test('a flow of plumbing only, shown with all events, says when it moved and never NaN', async () => {
    const quiet = structuredClone(data);
    const base = quiet.flows.find((flow) => flow.id !== 'Unsorted');

    if (base === undefined) {
      throw new Error('the sample has no flow');
    }

    quiet.flows.push({
      ...base,
      id: 'F-90',
      title: 'Only plumbing',
      state: 'doing',
      steps: undefined,
      events: base.events
        .slice(0, 1)
        .map((event) => ({ ...event, id: 'p-1', flowId: 'F-90', plumbing: true })),
      lastId: 'p-1',
    });

    const page = BoardPage.render({ data: quiet });
    const raw = await BrowserPage.measure<string>({
      html: page,
      width: 1440,
      dark: false,
      expression: `(async () => {
        localStorage.clear();
        ${WAIT}
        document.getElementById('bPlumb').click();
        await wait();
        const out = {};
        for (const view of ['compact', 'table']) {
          document.querySelector('[data-view="' + view + '"]').click();
          await wait();
          const row = document.querySelector('[data-id="F-90"]');
          out[view] = { text: row ? row.textContent : null, empty: document.querySelectorAll('time[datetime=""]').length };
        }
        localStorage.clear();
        return JSON.stringify(out);
      })()`,
    });
    const result: Record<string, { text: string | null; empty: number }> = JSON.parse(raw);

    for (const view of ['compact', 'table']) {
      expect(result[view].text, view).toContain('Only plumbing');
      expect(result[view].text, view).not.toContain('NaN');
      expect(result[view].empty, view).toBe(0);
    }
  });

  for (const width of [1440, 390]) {
    test(`${width}px: no view scrolls the page sideways`, async () => {
      const result = await run<Record<string, number>>({
        width,
        expression: `(async () => {
          localStorage.clear();
          ${WAIT}
          const out = {};
          for (const view of ['cards', 'compact', 'table']) {
            document.querySelector('[data-view="' + view + '"]').click();
            await wait();
            out[view] = document.documentElement.scrollWidth;
          }
          localStorage.clear();
          return JSON.stringify(out);
        })()`,
      });

      expect(Math.max(...Object.values(result))).toBeLessThanOrEqual(width + 1);
    });
  }
});
