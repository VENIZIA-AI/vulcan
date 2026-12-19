import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { BoardCommand } from '../commands/board.command.ts';
import { BoardServer } from '../server/server.ts';
import {
  createProject,
  removeProjects,
} from '../../../cli/src/__tests__/helpers/project.helper.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import {
  line,
  sampleLines,
  writeEvent,
  writeEvents,
} from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

/** A browser test loads the page, waits for it to start and for each click to land: more than the default five seconds. */
const BROWSER_MS = 30_000;

afterAll(async () => {
  await BoardServer.stop();
  await BrowserPage.close();
  await removeProjects();
});

afterEach(() => {
  return BoardServer.stop();
});

const SINCE = Date.parse('2026-11-01');

/** The page reads times by the real clock: the lines of a test are laid out from now, never from a fixed date. */
const SAMPLE_SPAN_MINUTES = 400; // above the minute of the new agent (300), so its line is in the past

/** Resolves when `condition` holds in the page, or after `ms`; the answer is the page's own view of it. */
const WAIT = (condition: string, ms: number): string => {
  return `(async () => {
  ${BoardTestPage.READY}
  const until = Date.now() + ${ms};
  while (Date.now() < until && !(${condition})) await new Promise((resolve) => setTimeout(resolve, 50));
})()`;
};

describe.skipIf(!hasBrowser)('the served board in a real browser', () => {
  test(
    'a new line of the log shows with no reload, and what the owner selected stays',
    async () => {
      const root = createProject({
        files: { '.agents/local/vulcan.manifest.json': '{}', '.git/HEAD': 'ref: refs/heads/x\n' },
      });
      const dir = join(root, '.agents/local');

      const base = Date.now() - SAMPLE_SPAN_MINUTES * 60_000;

      writeEvents({ root, events: sampleLines({ base }) });

      const server = await BoardServer.start({
        port: 0,
        dir,
        root: realpathSync(root),
        collect: () => {
          return BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } });
        },
      });
      const opened = await BrowserPage.measure<string>({
        url: server.url,
        width: 1440,
        dark: false,
        expression: `(async () => {
        await ${WAIT("document.getElementById('fresh')?.textContent.includes('live')", 5000)};
        window.__marker = 'the same page';
        const row = document.querySelector('#list tr.row');
        row.querySelector('.rowbtn').click();
        ${BoardTestPage.SETTLE}
        window.__selected = row.dataset.id;
        return JSON.stringify({
          agents: [...document.querySelectorAll('#dock .arow[data-agent]')].map((c) => c.dataset.agent),
          fresh: document.getElementById('fresh').textContent,
          errors: window.__errs || [],
        });
      })()`,
      });
      const before: { agents: string[]; fresh: string } = JSON.parse(opened);

      expect(before.fresh).toContain('live');
      expect(before.agents).not.toContain('brand-new-agent');

      writeEvent({
        root,
        event: line({
          base,
          minute: 300,
          kind: 'commit',
          actor: 'brand-new-agent',
          flow: 'F-9',
          summary: 'appears with no reload',
          ref: 'eeee111',
        }),
      });

      const result = await BrowserPage.evaluate({
        expression: `(async () => {
            await ${WAIT("document.querySelector('#dock .arow[data-agent=\"brand-new-agent\"]') && document.querySelector('#list tr.row[data-id=\"F-9\"]') && document.getElementById('tick').textContent.includes('appears with no reload')", 8000)};
            return JSON.stringify({
              marker: window.__marker,
              selected: window.__selected,
              agents: [...document.querySelectorAll('#dock .arow[data-agent]')].map((c) => c.dataset.agent),
              flows: [...document.querySelectorAll('#list tr.row')].map((row) => row.dataset.id),
              stillSelected: document.querySelector('#list tr.row[aria-current="true"]')?.dataset.id,
              detailOpen: !document.getElementById('detail').hidden,
              inTicker: document.getElementById('tick').textContent.includes('appears with no reload'),
              navigations: performance.getEntriesByType('navigation').length,
            });
          })()`,
      });
      const after: {
        marker: string;
        selected: string;
        agents: string[];
        flows: string[];
        navigations: number;
        stillSelected: string | undefined;
        detailOpen: boolean;
        inTicker: boolean;
      } = JSON.parse(result);

      expect(after.marker, 'the page was reloaded').toBe('the same page');
      expect(after.navigations).toBe(1);
      expect(after.agents).toContain('brand-new-agent');
      expect(after.flows).toContain('F-9');
      expect(after.stillSelected, 'what the owner selected is lost').toBe(after.selected);
      expect(after.detailOpen, 'the open flow was closed').toBe(true);
      expect(after.inTicker, 'the lines the ticker reads are stale').toBe(true);
    },
    BROWSER_MS,
  );

  test(
    'when the server stops the page says it is disconnected, and keeps showing the board',
    async () => {
      const root = createProject({ files: { '.agents/local/vulcan.manifest.json': '{}' } });
      const dir = join(root, '.agents/local');

      writeEvent({
        root,
        event: line({
          minute: 1,
          kind: 'commit',
          actor: 'a',
          flow: 'F-1',
          summary: 's',
          ref: 'abc1234',
        }),
      });

      const server = await BoardServer.start({
        port: 0,
        dir,
        root: realpathSync(root),
        collect: () => {
          return BoardCommand.collect({ root, since: SINCE, args: { repos: [], noGithub: true } });
        },
      });

      await BrowserPage.measure<string>({
        url: server.url,
        width: 1440,
        dark: false,
        expression: `(async () => { await ${WAIT("document.getElementById('fresh')?.textContent.includes('live')", 5000)}; return 'ok'; })()`,
      });
      await BoardServer.stop();

      const result = await BrowserPage.evaluate({
        expression: `(async () => {
          await ${WAIT("document.getElementById('fresh').textContent.includes('disconnected')", 8000)};
          return JSON.stringify({
            fresh: document.getElementById('fresh').textContent,
            flows: document.querySelectorAll('#list tr.row').length,
            body: document.body.innerText.length > 200,
          });
        })()`,
      });
      const seen: { fresh: string; flows: number; body: boolean } = JSON.parse(result);

      expect(seen.fresh).toContain('disconnected, retrying');
      expect(seen.flows).toBe(1);
      expect(seen.body, 'the page went blank').toBe(true);
    },
    BROWSER_MS,
  );

  test(
    'a stream that keeps dropping is retried with a growing wait, and a message resets it',
    async () => {
      const data = {
        ...sampleData({ base: Date.now() - 100 * 60_000 }),
        live: { stream: '/stream?t=x' },
      };
      const stub = `<script>
      localStorage.clear();
      window.__sources = [];
      window.EventSource = class {
        constructor(url) { this.url = url; this.at = Date.now(); this.closed = false; window.__sources.push(this); }
        close() { this.closed = true; }
      };
    </script>`;
      const html = BoardTestPage.html({ data }).replace(
        '<script type="application/json"',
        `${stub}<script type="application/json"`,
      );
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark: false,
        expression: `(async () => {
        ${BoardTestPage.READY}
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const drop = async () => {
          const dropped = Date.now();
          const count = window.__sources.length;
          window.__sources.at(-1).onerror();
          await ${WAIT('window.__sources.length > count', 6000)};
          return window.__sources.at(-1).at - dropped;
        };
        const started = window.__sources.length;
        const first = await drop();
        const afterOne = document.getElementById('fresh').textContent;
        const second = await drop();
        window.__sources.at(-1).onmessage({ data: JSON.stringify(${JSON.stringify(data)}) });
        await sleep(100);
        const live = document.getElementById('fresh').textContent;
        const third = await drop();
        return JSON.stringify({ started, count: window.__sources.length, afterOne, live, waits: [first, second, third] });
      })()`,
      });
      const seen: {
        started: number;
        count: number;
        afterOne: string;
        live: string;
        waits: number[];
      } = JSON.parse(raw);

      expect(seen.started).toBe(1);
      expect(seen.afterOne).toContain('disconnected');
      expect(seen.live).toContain('live');
      expect(seen.count).toBe(4);
      expect(seen.waits[0]).toBeGreaterThanOrEqual(900);
      expect(seen.waits[0]).toBeLessThan(1800);
      expect(seen.waits[1], 'the second drop waits about twice as long').toBeGreaterThanOrEqual(
        1900,
      );
      expect(seen.waits[2], 'a message in between resets the wait').toBeLessThan(1800);
    },
    BROWSER_MS,
  );

  test(
    'a snapshot that carries a roster and lanes reorders the rows and labels the helper; nobody goes',
    async () => {
      const data = {
        ...sampleData({ base: Date.now() - 100 * 60_000 }),
        live: { stream: '/stream?t=x' },
      };
      const next = {
        ...data,
        roster: ['veni-forge', 'pnt-vulcan-1'],
        lanes: { 'pnt-ignis-1': 'pnt-vulcan-1' },
      };
      const stub = `<script>
      localStorage.clear();
      window.__sources = [];
      window.EventSource = class { constructor() { window.__sources.push(this); } close() {} };
    </script>`;
      const html = BoardTestPage.html({ data }).replace(
        '<script type="application/json"',
        `${stub}<script type="application/json"`,
      );
      const raw = await BrowserPage.measure<string>({
        html,
        width: 1440,
        dark: false,
        expression: `(async () => {
        ${BoardTestPage.READY}
        const dock = () => [...document.querySelectorAll('#dock .arow[data-agent]')].map((c) => c.dataset.agent);
        const before = dock();
        window.__sources[0].onmessage({ data: JSON.stringify(${JSON.stringify(next)}) });
        await ${WAIT("dock()[0] === 'veni-forge'", 3000)};
        const helper = document.querySelector('#dock .arow[data-agent="pnt-ignis-1"] .nm').innerText;
        return JSON.stringify({ before, after: dock(), helper });
      })()`,
      });
      const seen: { before: string[]; after: string[]; helper: string } = JSON.parse(raw);

      expect(seen.before).toHaveLength(4);
      expect(seen.after).toEqual(['veni-forge', 'pnt-vulcan-1', 'pnt-ardor-1', 'pnt-ignis-1']);
      expect(seen.helper).toContain('under pnt-vulcan-1');
    },
    BROWSER_MS,
  );
});
