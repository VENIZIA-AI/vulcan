import { afterAll, describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const data = sampleData({ base: Date.now() - 100 * 60_000 });
const WORK = data.flows.filter((flow) => flow.id !== 'Unsorted');
const TAB_STATES: Record<string, string[]> = {
  running: ['doing', 'ask'],
  paused: ['waiting'],
  todo: ['todo'],
  done: ['done', 'dropped'],
};
const idsOf = (tab: string): string[] =>
  WORK.filter((flow) => TAB_STATES[tab]?.includes(flow.state))
    .map((flow) => flow.id)
    .sort();
const ASK = WORK.find((flow) => flow.state === 'ask');
const TICKER_ACTIONS = ['merge', 'release', 'msg', 'commit', 'pr', 'decision'];

/**
 * In the page: `settle` after a click or key, `key(node, name)` presses a key on a node (React reads it as it bubbles),
 * `type(node, text)` writes into a controlled input, `ids()` the rows of the work table.
 */
const TOOLS = `
  const settle = async () => { ${BoardTestPage.SETTLE} };
  const key = async (node, name) => { node.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); await settle(); };
  const type = async (node, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, text);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  };
  const ids = () => [...document.querySelectorAll('#list tr.row')].map((row) => row.dataset.id);
`;

/** The page of `page`, its storage emptied and then filled with `storage` before the application reads it. */
const htmlOf = (opts: { page?: IBoardData; storage?: Record<string, string> }): string => {
  const sets = Object.entries(opts.storage ?? {})
    .map(
      ([name, value]) => `localStorage.setItem(${JSON.stringify(name)},${JSON.stringify(value)});`,
    )
    .join('');

  return BoardTestPage.html({ data: opts.page ?? data }).replace(
    '<script type="application/json"',
    `<script>localStorage.clear();${sets}</script><script type="application/json"`,
  );
};

const run = async <TResult>(opts: {
  body: string;
  page?: IBoardData;
  storage?: Record<string, string>;
  width?: number;
  dark?: boolean;
}): Promise<TResult> => {
  const raw = await BrowserPage.measure<string>({
    html: htmlOf(opts),
    width: opts.width ?? 1440,
    dark: opts.dark ?? false,
    expression: `(async () => {
      ${BoardTestPage.READY}
      ${TOOLS}
      ${opts.body}
    })()`,
  });
  const result: TResult = JSON.parse(raw);

  return result;
};

describe.skipIf(!hasBrowser)('the work pane: tabs, table, keys and the panes beside it', () => {
  test('the four tabs list the right flows with their counts, the arrows move the selected tab, and it is stored', async () => {
    const result = await run<{
      tabs: Record<string, { ids: string[]; count: string; selected: string | null }>;
      headers: string[];
      afterArrow: {
        selected: string | null;
        focused: string;
        ids: string[];
        stored: string | null;
      };
      errors: string[];
    }>({
      body: `
        const tabs = {};
        for (const name of ['running', 'paused', 'todo', 'done']) {
          const tab = document.getElementById('tab-' + name);
          tab.click();
          await settle();
          tabs[name] = { ids: ids().sort(), count: tab.querySelector('b').textContent, selected: tab.getAttribute('aria-selected') };
        }
        const headers = [...document.querySelectorAll('.t-work th')].map((th) => th.textContent);
        const running = document.getElementById('tab-running');
        running.click();
        await settle();
        running.focus();
        await key(running, 'ArrowRight');
        const paused = document.getElementById('tab-paused');
        return JSON.stringify({
          tabs,
          headers,
          afterArrow: { selected: paused.getAttribute('aria-selected'), focused: document.activeElement.id, ids: ids().sort(), stored: localStorage.getItem('board:acme:tab') },
          errors: window.__errs,
        });
      `,
    });

    expect(result.errors).toEqual([]);
    expect(result.headers).toEqual([
      'Needs you',
      'Code',
      'Title',
      'Agent',
      'Steps',
      'Tok',
      'Age',
      'PR · CI',
    ]);

    for (const tab of Object.keys(TAB_STATES)) {
      expect(result.tabs[tab]?.ids, tab).toEqual(idsOf(tab));
      expect(result.tabs[tab]?.count, tab).toBe(String(idsOf(tab).length));
      expect(result.tabs[tab]?.selected, tab).toBe('true');
    }

    expect(result.afterArrow).toEqual({
      selected: 'true',
      focused: 'tab-paused',
      ids: idsOf('paused'),
      stored: 'paused',
    });
  });

  test('the stored tab is the one shown when the page opens', async () => {
    const result = await run<{ selected: string | null; ids: string[] }>({
      storage: { 'board:acme:tab': 'paused' },
      body: `return JSON.stringify({ selected: document.getElementById('tab-paused').getAttribute('aria-selected'), ids: ids().sort() });`,
    });

    expect(result).toEqual({ selected: 'true', ids: idsOf('paused') });
  });

  test('/ focuses the search, typing narrows the rows, and Esc in it clears it', async () => {
    expect(ASK).toBeDefined();

    const result = await run<{ focused: string; narrowed: string[]; cleared: string[] }>({
      body: `
        await key(document, '/');
        const q = document.getElementById('q');
        const focused = document.activeElement.id;
        await type(q, ${JSON.stringify(ASK?.id)});
        const narrowed = ids();
        await key(q, 'Escape');
        return JSON.stringify({ focused, narrowed, cleared: ids().sort() });
      `,
    });

    expect(result.focused).toBe('q');
    expect(result.narrowed).toEqual([ASK?.id ?? '']);
    expect(result.cleared).toEqual(idsOf('running'));
  });

  test('j and k move through the rows and open each; c copies the open code and says so', async () => {
    const result = await run<{
      first: string | undefined;
      afterJ: { focused: string | undefined; current: string | undefined; title: string };
      afterK: string | undefined;
      copied: string;
      toast: string;
      errors: string[];
    }>({
      body: `
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } });
        const first = ids()[0];
        await key(document, 'j');
        const afterJ = {
          focused: document.activeElement.closest('tr')?.dataset.id,
          current: document.querySelector('tr.row[aria-current="true"]')?.dataset.id,
          title: document.querySelector('#dBody h2').textContent,
        };
        await key(document, 'j');
        await key(document, 'k');
        const afterK = document.querySelector('tr.row[aria-current="true"]')?.dataset.id;
        await key(document, 'c');
        return JSON.stringify({ first, afterJ, afterK, copied: window.__copied, toast: document.getElementById('say').textContent, errors: window.__errs });
      `,
    });
    const first = WORK.find((flow) => flow.id === result.first);

    expect(result.errors).toEqual([]);
    expect(result.afterJ).toEqual({
      focused: result.first,
      current: result.first,
      title: first?.title ?? '',
    });
    expect(result.afterK).toBe(result.first);
    expect(result.copied).toBe(result.first ?? '');
    expect(result.toast).toBe(`Copied: ${result.first}`);
  });

  test('a question that needs the owner has a button that copies the line recording the answer', async () => {
    const result = await run<{ copied: string; buttons: number; errors: string[] }>({
      body: `
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copied = text; } } });
        const row = document.querySelector('#strip li.sc.ask[data-flow="${ASK?.id}"]');
        row.querySelector('.a button').click();
        await new Promise((resolve) => setTimeout(resolve, 100));
        return JSON.stringify({ copied: window.__copied, buttons: document.querySelectorAll('#strip li.sc.ask .a button').length, errors: window.__errs });
      `,
    });

    expect(result.errors).toEqual([]);
    expect(result.buttons).toBeGreaterThan(0);
    expect(result.copied).toBe(
      `bun node_modules/.bin/vulcan flow set ${ASK?.id} doing --next '<the answer>'`,
    );
  });

  test('the page marks a hidden tab, which stops the faces, and marks it seen again', async () => {
    const result = await run<{ seen: string; hidden: string; again: string; errors: string[] }>({
      body: `
        const state = () => document.documentElement.dataset.tab;
        const set = async (hidden) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
          document.dispatchEvent(new Event('visibilitychange'));
          await settle();
        };
        const seen = state();
        await set(true);
        const hidden = state();
        await set(false);
        return JSON.stringify({ seen, hidden, again: state(), errors: window.__errs });
      `,
    });

    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({ seen: 'seen', hidden: 'hidden', again: 'seen' });
  });

  test('j and k start from the focused row, k with nothing open starts at the last row, and Esc returns to the row that is open', async () => {
    const result = await run<{
      total: number;
      fromFocus: string | undefined;
      expectedFromFocus: string | undefined;
      lastOnK: string | undefined;
      expectedLast: string | undefined;
      backTo: string | undefined;
      expectedBack: string | undefined;
      errors: string[];
    }>({
      body: `
        const buttons = () => [...document.querySelectorAll('#list .rowbtn')];
        const idOf = (node) => node?.closest('tr')?.dataset.id;
        const all = ids();
        buttons()[0].focus();
        await key(document, 'j');
        const fromFocus = document.querySelector('tr.row[aria-current="true"]')?.dataset.id;
        document.querySelector('#detail .c-x').click();
        await settle();
        document.activeElement.blur();
        await key(document, 'k');
        const lastOnK = document.querySelector('tr.row[aria-current="true"]')?.dataset.id;
        document.querySelector('#detail .c-x').click();
        await settle();
        buttons()[0].focus();
        await key(document, 'j');
        await key(document, 'j');
        document.querySelector('#detail .mini').focus();
        await key(document, 'Escape');
        return JSON.stringify({
          total: all.length,
          fromFocus,
          expectedFromFocus: all[1],
          lastOnK,
          expectedLast: all[all.length - 1],
          backTo: idOf(document.activeElement),
          expectedBack: all[2],
          errors: window.__errs,
        });
      `,
    });

    expect(result.errors).toEqual([]);
    expect(result.total).toBeGreaterThan(2);
    expect(result.fromFocus).toBe(result.expectedFromFocus);
    expect(result.lastOnK).toBe(result.expectedLast);
    expect(result.backTo).toBe(result.expectedBack);
  });

  test('a row shows its whole title under it only when its column cuts the title', async () => {
    const result = await run<{
      short: string | undefined;
      long: string | undefined;
      errors: string[];
    }>({
      body: `
        const row = document.querySelector('#list tr.row');
        const hover = async () => {
          row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
          await settle();
          return row.dataset.cut;
        };
        const short = await hover();
        row.querySelector('.c-title').textContent = 'a title that is much too long for its column '.repeat(12);
        const long = await hover();
        return JSON.stringify({ short, long, errors: window.__errs });
      `,
    });

    expect(result.errors).toEqual([]);
    expect(result.short).toBeUndefined();
    expect(result.long).toBe('true');
  });

  test('the ticker lists only merges, releases, messages, commits, pull requests and decisions, newest first', async () => {
    const result = await run<{ actions: string[]; times: string[] }>({
      body: `
        const lines = [...document.querySelectorAll('#tick ul.tl li')];
        return JSON.stringify({
          actions: lines.map((line) => [...line.querySelector('.k').classList].find((one) => one.startsWith('k-')).slice(2)),
          times: lines.map((line) => line.querySelector('time').getAttribute('datetime')),
        });
      `,
    });
    const expected = data.flows
      .flatMap((flow) => flow.events)
      .filter((event) => event.plumbing !== true && TICKER_ACTIONS.includes(event.action));

    expect(result.actions.length).toBe(Math.min(14, expected.length));
    expect(result.actions.length).toBeGreaterThan(0);

    for (const action of result.actions) {
      expect(TICKER_ACTIONS).toContain(action);
    }

    expect(result.times).toEqual([...result.times].sort().reverse());
  });

  test('the needs strip lists each flow that asks; the sample has no open pull request with green checks', async () => {
    const result = await run<{ asks: string[]; merges: number; count: string }>({
      body: `return JSON.stringify({
        asks: [...document.querySelectorAll('#strip li.sc.ask')].map((one) => one.dataset.flow).sort(),
        merges: document.querySelectorAll('#strip li.sc.merge').length,
        count: document.querySelector('#stripTitle b').textContent,
      });`,
    });
    const asks = WORK.filter((flow) => flow.state === 'ask').map((flow) => flow.id);

    expect(asks.length).toBeGreaterThan(0);
    expect(result).toEqual({ asks: asks.sort(), merges: 0, count: String(asks.length) });
  });

  test('a grip moves an agent with Space, ArrowDown, Space, and the order is stored', async () => {
    const result = await run<{ before: string[]; after: string[]; stored: string[] }>({
      body: `
        const names = () => [...document.querySelectorAll('#dock .arow')].map((row) => row.dataset.agent);
        const before = names();
        const grip = () => document.querySelector('#dock .arow[data-agent="' + before[0] + '"] .grip');
        grip().focus();
        await key(grip(), ' ');
        await key(grip(), 'ArrowDown');
        await key(grip(), ' ');
        return JSON.stringify({ before, after: names(), stored: JSON.parse(localStorage.getItem('board:acme:order')) });
      `,
    });
    const [one, two, ...rest] = result.before;
    const moved = [two ?? '', one ?? '', ...rest];

    expect(result.before.length).toBeGreaterThan(1);
    expect(result.after).toEqual(moved);
    expect(result.stored).toEqual(moved);
  });

  test('a splitter moves with ArrowRight and its size is stored', async () => {
    const result = await run<{ before: number; after: number; stored: number; now: string | null }>(
      {
        body: `
        const dock = document.getElementById('dock');
        const sep = document.querySelector('.sep.v[role="separator"]');
        const before = dock.offsetWidth;
        sep.focus();
        await key(sep, 'ArrowRight');
        return JSON.stringify({ before, after: dock.offsetWidth, stored: JSON.parse(localStorage.getItem('board:acme:side')), now: sep.getAttribute('aria-valuenow') });
      `,
      },
    );

    expect(result.stored).toBe(result.before + 16);
    expect(result.after).toBe(result.stored);
    expect(result.now).toBe(String(result.stored));
  });

  test('the theme and motion buttons set the page and are stored', async () => {
    const result = await run<Record<string, string | null>>({
      body: `
        const root = document.documentElement;
        const out = { motionAtStart: root.dataset.motion ?? null, themeAtStart: root.dataset.boardTheme ?? null };
        document.getElementById('bTheme').click();
        await settle();
        out.theme = root.dataset.boardTheme ?? null;
        out.themeStored = localStorage.getItem('board:acme:theme');
        out.themeText = document.getElementById('bTheme').textContent;
        document.getElementById('bMotion').click();
        await settle();
        out.motion = root.dataset.motion ?? null;
        out.motionStored = localStorage.getItem('board:acme:motion');
        out.motionText = document.getElementById('bMotion').textContent;
        return JSON.stringify(out);
      `,
    });

    expect(result).toEqual({
      motionAtStart: 'on',
      themeAtStart: null,
      theme: 'dark',
      themeStored: 'dark',
      themeText: 'dark',
      motion: 'off',
      motionStored: 'off',
      motionText: 'motion: off',
    });
  });

  test('the flow details: the long summaries of all events wrap in the panel, and the text of a line ends above the next', async () => {
    const flow = WORK.find((one) => one.state === 'doing' && one.events.length > 0);
    const first = flow?.events[0];

    if (flow === undefined || first === undefined) {
      throw new Error('the sample day has no running flow with events');
    }

    const summary = `Rà soát từng bảng adoption của IGNIS trong backend và ghi lại mọi chỗ còn dùng đường cũ ${'src/very/long/path/'.repeat(4)}`;
    const long: IBoardData = {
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
          lastId: 'long-29',
        },
      ],
    };
    const result = await run<{
      count: number;
      spilling: number;
      colliding: number;
      narrowest: number;
      shortest: number;
    }>({
      page: long,
      body: `
        document.querySelector('tr.row[data-id="${flow.id}"] .rowbtn').click();
        await settle();
        document.querySelector('#detail .d-all').click();
        await settle();
        const nodes = [...document.querySelectorAll('#detail ul.evs li.el')];
        const rows = nodes.map((row) => row.getBoundingClientRect());
        const texts = nodes.map((row) => row.querySelector('.tx').getBoundingClientRect());
        const textBottom = (row) => {
          const range = document.createRange();
          range.selectNodeContents(row.querySelector('.tx'));
          return range.getBoundingClientRect().bottom;
        };
        return JSON.stringify({
          count: nodes.length,
          spilling: nodes.filter((row) => row.scrollHeight > row.clientHeight + 1).length,
          colliding: nodes.filter((row, index) => index < nodes.length - 1 && textBottom(row) > rows[index + 1].top + 0.5).length,
          narrowest: Math.min(...texts.map((box) => box.width)),
          shortest: Math.min(...texts.map((box) => box.height)),
        });
      `,
    });

    expect(result.count).toBe(30);
    expect(result.colliding).toBe(0);
    expect(result.spilling).toBe(0);
    expect(result.narrowest).toBeGreaterThan(200);
    expect(result.shortest).toBeGreaterThan(30);
  });

  for (const dark of [false, true]) {
    test(`the work tabs, ${dark ? 'dark' : 'light'}: a mouse reaches each one, and the splitter above them still takes a drag beside them`, async () => {
      const result = await run<{ hit: string[]; splitter: boolean }>({
        width: 1512,
        dark,
        body: `
          const tabs = [...document.querySelectorAll('#work [role="tab"]')];
          const hit = tabs.map((tab) => {
            const box = tab.getBoundingClientRect();
            return [box.top + 1, box.top + box.height / 2, box.bottom - 1]
              .every((y) => tab.contains(document.elementFromPoint(box.left + box.width / 2, y))) ? tab.id : 'covered';
          });
          const bar = document.querySelector('#work').previousElementSibling;
          const box = bar.getBoundingClientRect();
          const splitter = document.elementFromPoint(box.right - 20, box.top + box.height / 2) === bar;
          return JSON.stringify({ hit, splitter });
        `,
      });

      expect(result.hit).toEqual(['tab-running', 'tab-paused', 'tab-todo', 'tab-done']);
      expect(result.splitter).toBe(true);
    });
  }

  test('a search with nothing in the open tab moves to the first tab that has a match; otherwise the tab stays', async () => {
    const done = idsOf('done')[0] ?? '';
    const running = idsOf('running')[0] ?? '';
    const result = await run<Record<string, { tab: string | undefined; ids: string[] }>>({
      body: `
        const input = document.querySelector('.srch');
        const at = () => ({ tab: document.querySelector('#work [role="tab"][aria-selected="true"]').dataset.tab, ids: ids() });
        const out = {};
        document.getElementById('tab-todo').click();
        await settle();
        await type(input, '${done}');
        out.elsewhere = at();
        document.getElementById('tab-todo').click();
        await settle();
        out.picked = at();
        await type(input, '');
        document.getElementById('tab-running').click();
        await settle();
        await type(input, '${running}');
        out.here = at();
        await type(input, 'nothing-has-these-words');
        out.nowhere = at();
        return JSON.stringify(out);
      `,
    });

    expect(result['elsewhere']).toEqual({ tab: 'done', ids: [done] });
    expect(result['picked']).toEqual({ tab: 'todo', ids: [] });
    expect(result['here']).toEqual({ tab: 'running', ids: [running] });
    expect(result['nowhere']).toEqual({ tab: 'running', ids: [] });
  });

  for (const width of [1440, 390]) {
    for (const dark of [false, true]) {
      test(`the flow details at ${width}, ${dark ? 'dark' : 'light'}: in all events the time, the actor, the type and the summary never sit on each other`, async () => {
        const flow = WORK.find((one) => one.state === 'doing' && one.events.length > 0);
        const first = flow?.events[0];

        if (flow === undefined || first === undefined) {
          throw new Error('the sample day has no running flow with events');
        }

        const actors = ['bana-forge', 'a-much-longer-agent-name-that-has-to-wrap-somewhere'];
        const named: IBoardData = {
          ...data,
          flows: [
            {
              ...flow,
              events: actors.map((actor, index) => ({
                ...first,
                id: `named-${index}`,
                actor,
                action: 'flow title',
                summary: 'Backend dùng hết IGNIS (bảng adoption IGNIS)',
              })),
              lastId: 'named-1',
            },
          ],
        };
        const result = await run<{ count: number; overlaps: string[]; outside: number }>({
          page: named,
          width,
          dark,
          body: `
            document.querySelector('tr.row[data-id="${flow.id}"] .rowbtn').click();
            await settle();
            document.querySelector('#detail .d-all').click();
            await settle();
            const lines = [...document.querySelectorAll('#detail ul.evs li.el')];
            const overlaps = [];
            let outside = 0;
            for (const line of lines) {
              const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
              const pieces = [];
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (node.textContent.trim() === '') continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const box of range.getClientRects()) pieces.push({ node, text: node.textContent.trim(), box });
              }
              const edge = line.getBoundingClientRect();
              outside += pieces.filter(({ box }) => box.left < edge.left - 1 || box.right > edge.right + 1).length;
              pieces.forEach((one, index) => {
                for (const other of pieces.slice(index + 1)) {
                  const across = Math.min(one.box.right, other.box.right) - Math.max(one.box.left, other.box.left);
                  const down = Math.min(one.box.bottom, other.box.bottom) - Math.max(one.box.top, other.box.top);
                  if (one.node !== other.node && across > 1 && down > 4) overlaps.push(one.text + ' / ' + other.text);
                }
              });
            }
            return JSON.stringify({ count: lines.length, overlaps, outside });
          `,
        });

        expect(result.count).toBe(actors.length);
        expect(result.overlaps).toEqual([]);
        expect(result.outside).toBe(0);
      });
    }
  }

  for (const width of [390, 800]) {
    for (const dark of [false, true]) {
      test(`the flow details at ${width}, ${dark ? 'dark' : 'light'}: the open panel fills the screen under the header, and nothing behind it shows through`, async () => {
        const flow = WORK.find((one) => one.state === 'doing' && one.events.length > 0);

        if (flow === undefined) {
          throw new Error('the sample day has no running flow with events');
        }

        const result = await run<{
          left: number;
          right: number;
          bottom: number;
          wide: number;
          tall: number;
          background: string;
          behind: number;
          closed: boolean;
        }>({
          width,
          dark,
          body: `
            document.querySelector('tr.row[data-id="${flow.id}"] .rowbtn').click();
            await settle();
            const panel = document.getElementById('detail');
            const box = panel.getBoundingClientRect();
            let behind = 0;
            for (let x = 2; x < innerWidth; x += 20) {
              for (let y = box.top + 2; y < innerHeight; y += 20) {
                if (!panel.contains(document.elementFromPoint(x, y))) behind += 1;
              }
            }
            const out = { left: box.left, right: box.right, bottom: box.bottom, wide: innerWidth, tall: innerHeight, background: getComputedStyle(panel).backgroundColor, behind };
            panel.querySelector('.c-x').click();
            await settle();
            out.closed = panel.hidden && getComputedStyle(panel).display === 'none';
            return JSON.stringify(out);
          `,
        });

        expect(result.left).toBe(0);
        expect(result.right).toBe(result.wide);
        expect(result.bottom).toBe(result.tall);
        expect(result.background).not.toBe('rgba(0, 0, 0, 0)');
        expect(result.behind).toBe(0);
        expect(result.closed).toBe(true);
      });
    }
  }

  test('the table: the code column fits the whole id, three digits or a long key, with the id as title, and a long title or current step leaves the columns fixed', async () => {
    const longIds = ['VULZ-ACME-140', 'VULZ-ACME-175', 'VULZ-VULCAN-1234'];
    const running = WORK.filter((flow) => TAB_STATES['running']?.includes(flow.state));
    const wide: IBoardData = {
      ...data,
      flows: running.slice(0, longIds.length).map((flow, index) => ({
        ...flow,
        id: longIds[index] ?? flow.id,
        next: 'The current step.',
      })),
    };
    const result = await run<{
      kept: boolean;
      steps: number;
      cells: { text: string; title: string; clipped: boolean }[];
    }>({
      page: wide,
      body: `
        const widths = () => [...document.querySelectorAll('.t-work th')].map((th) => th.getBoundingClientRect().width).join();
        const before = widths();
        const cells = [...document.querySelectorAll('#list td.cd')].map((cell) => ({
          text: cell.querySelector('.rowbtn').textContent,
          title: cell.querySelector('.rowbtn').title,
          clipped: cell.scrollWidth > cell.clientWidth,
        }));
        document.querySelector('#list tr.row .c-title').append(' a-title-much-longer-than-its-column-can-show-'.repeat(4));
        document.querySelector('#list tr.row .c-now').append(' a-current-step-much-longer-than-its-column-can-show-'.repeat(4));
        await settle();
        return JSON.stringify({ kept: widths() === before, steps: document.querySelectorAll('#list .c-now').length, cells });
      `,
    });

    expect(result.cells.length).toBe(Math.min(longIds.length, running.length));
    expect(result.kept).toBe(true);
    expect(result.steps).toBe(result.cells.length);

    for (const cell of result.cells) {
      expect(longIds).toContain(cell.text);
      expect(cell.title).toBe(cell.text);
      expect(cell.clipped, cell.text).toBe(false);
    }
  });

  for (const width of [960, 1280, 1720, 2560]) {
    for (const dark of [false, true]) {
      test(`the table at ${width} px, ${dark ? 'dark' : 'light'}: the title has room and nothing scrolls sideways`, async () => {
        const result = await run<{
          titleWidth: number;
          tips: boolean;
          listSideways: number;
          pageWidth: number;
        }>({
          width,
          dark,
          body: `
            const list = document.getElementById('list');
            return JSON.stringify({
              titleWidth: document.querySelector('#list tr.row td.ti').getBoundingClientRect().width,
              tips: [...document.querySelectorAll('#list tr.row td.ti')].every((cell) => cell.querySelector('.tip').textContent === cell.querySelector('.c-title').textContent),
              listSideways: list.scrollWidth - list.clientWidth,
              pageWidth: document.documentElement.scrollWidth,
            });
          `,
        });

        expect(result.titleWidth).toBeGreaterThanOrEqual(240);
        expect(result.tips).toBe(true);
        expect(result.listSideways).toBeLessThanOrEqual(1);
        expect(result.pageWidth).toBeLessThanOrEqual(width + 1);
      });
    }
  }

  test('at 1280 px the details panel opens beside the table, a row click moves it, and Esc closes it with focus back', async () => {
    const result = await run<Record<string, unknown>>({
      width: 1280,
      body: `
        const detail = document.getElementById('detail');
        const list = document.getElementById('list');
        const first = document.querySelector('#list tr.row .rowbtn');
        first.focus();
        first.click();
        await settle();
        const out = { open: !detail.hidden, width: Math.round(detail.getBoundingClientRect().width) };
        const second = document.querySelectorAll('#list tr.row .rowbtn')[1];
        second.click();
        await settle();
        out.moved = !detail.hidden && detail.querySelector('.top .code').textContent === second.closest('tr').dataset.id;
        out.pageSideways = document.documentElement.scrollWidth > window.innerWidth + 1;
        out.tableSideways = list.scrollWidth > list.clientWidth + 1;
        detail.querySelector('.c-x').focus();
        await key(document.activeElement, 'Escape');
        out.afterEsc = detail.hidden;
        out.focusBack = document.activeElement === first;
        out.errors = window.__errs;
        return JSON.stringify(out);
      `,
    });

    expect(result).toEqual({
      open: true,
      width: 400,
      moved: true,
      pageSideways: false,
      tableSideways: false,
      afterEsc: true,
      focusBack: true,
      errors: [],
    });
  });

  test('a flow of plumbing only is left out of every tab, and no time reads NaN or empty', async () => {
    const base = WORK[0];

    if (base === undefined) {
      throw new Error('the sample has no flow');
    }

    const quiet: IBoardData = structuredClone(data);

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

    const result = await run<{ shown: boolean; nan: boolean; empty: number; errors: string[] }>({
      page: quiet,
      body: `
        let shown = false;
        for (const name of ['running', 'paused', 'todo', 'done']) {
          document.getElementById('tab-' + name).click();
          await settle();
          shown = shown || ids().includes('F-90');
        }
        return JSON.stringify({ shown, nan: document.body.innerText.includes('NaN'), empty: document.querySelectorAll('time[datetime=""]').length, errors: window.__errs });
      `,
    });

    expect(result).toEqual({ shown: false, nan: false, empty: 0, errors: [] });
  });
});
