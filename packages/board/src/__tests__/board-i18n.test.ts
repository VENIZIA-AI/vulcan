import { afterAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { BoardPage } from '../page/page.ts';
import { DICTIONARY } from '../ui/i18n/dictionary.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { line, sampleLines } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => BrowserPage.close());

const UI = join(import.meta.dir, '..', 'ui');
const sources = (opts: { folder: string }): string[] =>
  readdirSync(opts.folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(opts.folder, entry.name);

    if (entry.isDirectory()) {
      return sources({ folder: path });
    }

    return /\.tsx?$/.test(entry.name) && entry.name !== 'dictionary.ts'
      ? [readFileSync(path, 'utf8')]
      : [];
  });

/**
 * Every dotted key the page asks for: `t('x.y')`, the keys kept in its tables, and every key of a family built from a
 * name (`t(\`vm.${mode}\`)` asks for each `vm.*`).
 */
const keysUsed = (): string[] => {
  const code = sources({ folder: UI }).join('\n');
  const found = new Set<string>();

  for (const match of code.matchAll(/\bt\('([a-z]\w*\.[\w.]+)'\)/g)) {
    found.add(match[1]);
  }

  for (const match of code.matchAll(/'((?:lt|ctx|nx|nw|g|st|k)\.[\w.]+)'/g)) {
    found.add(match[1]);
  }

  for (const match of code.matchAll(/t\(`([a-z]\w*)\.\$\{/g)) {
    for (const key of Object.keys(DICTIONARY.en).filter((one) => one.startsWith(`${match[1]}.`))) {
      found.add(key);
    }
  }

  return [...found].sort();
};

describe('the keys of the page are all defined', () => {
  test('every dotted key it asks for has an English and a Vietnamese text', () => {
    const keys = keysUsed();

    expect(keys.length).toBeGreaterThan(10);

    for (const key of keys) {
      expect(key in DICTIONARY.en, `English text of ${key}`).toBe(true);
      expect(key in DICTIONARY.vi, `Vietnamese text of ${key}`).toBe(true);
    }
  });
});

describe('the page before any script runs (a viewer without scripts, or a script that stops early)', () => {
  const page = (): string =>
    BoardPage.render({ data: sampleData({ base: Date.now() - 60 * 60_000 }) });
  const markup = (): string =>
    page()
      .split('<body>')[1]
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '');

  test('no text and no label is a dotted key', () => {
    const texts = [...markup().matchAll(/>([^<>]+)</g)]
      .map((match) => match[1].trim())
      .filter((text) => text !== '');
    const labels = [
      ...markup().matchAll(/(?<![-\w])(?:aria-label|title|placeholder|alt)="([^"]*)"/g),
    ].map((match) => match[1]);

    expect([...texts, ...labels].filter((text) => /^[a-z]\w*\.[\w.]+$/.test(text))).toEqual([]);
  });

  test('the text is the English one, not the Vietnamese key it is looked up by', () => {
    const texts = [...markup().matchAll(/>([^<>]+)</g)].map((match) => match[1].trim());
    const labels = [
      ...markup().matchAll(/(?<![-\w])(?:aria-label|title|placeholder|alt)="([^"]*)"/g),
    ].map((match) => match[1]);

    expect([...texts, ...labels].filter((text) => /[À-ỹ]/.test(text))).toEqual([]);
  });
});

/** A day of work with many lines: every kind the log has, many flows, many agents, and a pull request that merged. */
const busyData = (): IBoardData => {
  const base = Date.now() - 300 * 60_000;
  const lines = sampleLines({ base });
  const agents = ['pnt-a-1', 'pnt-b-1', 'pnt-c-1', 'pnt-d-1', 'hub-agent', 'worker-9'];

  for (let flow = 6; flow < 40; flow++) {
    const actor = agents[flow % agents.length];

    lines.push(
      line({ base, minute: flow * 3, kind: 'session-start', actor, summary: 'startup' }),
      line({
        base,
        minute: flow * 3 + 1,
        kind: 'commit',
        actor,
        flow: `F-${flow}`,
        summary: `work on flow ${flow}`,
        ref: `c${flow}`,
      }),
      line({
        base,
        minute: flow * 3 + 2,
        kind: 'msg-sent',
        actor,
        flow: `F-${flow}`,
        summary: 'status',
        ref: 'to:veni-forge',
      }),
    );

    if (flow % 4 === 0) {
      lines.push(
        line({
          base,
          minute: flow * 3 + 2,
          kind: 'needs-owner',
          actor,
          flow: `F-${flow}`,
          summary: 'Which way?',
        }),
      );
    }

    if (flow % 5 === 0) {
      lines.push(
        line({
          base,
          minute: flow * 3 + 2,
          kind: 'pr',
          actor,
          flow: `F-${flow}`,
          summary: 'merged',
          ref: `merged:${flow}`,
        }),
      );
    }
  }

  lines.push(
    line({ base, minute: 250, kind: 'subagent-stop', actor: 'worker-9', summary: 'Explore a1' }),
    line({ base, minute: 251, kind: 'session-stop', actor: 'worker-9', summary: 'turn ended' }),
  );

  const log = FlowFold.fromLog({ events: lines });
  const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

  // The first flows carry what the new cards print: lists, apps, a tracker id and due days overdue, soon and far.
  const day = (offset: number): string =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  [-2, 1, 30].forEach((offset, index) =>
    Object.assign(flows[index], {
      steps: [
        { text: 'first', done: true },
        { text: 'second', done: false },
      ],
      checks: [{ text: 'a check', done: false }],
      apps: ['web', 'admin'],
      due: day(offset),
      tracker: `TRK-${index + 1}`,
      next: 'agent-a checks it. Then the owner closes it.',
    }),
  );

  return {
    ...sampleData({ base }),
    flows,
    decisions,
    agents: log.agents,
    roles: { 'pnt-a-1': 'Backend' },
  };
};

interface ISweep {
  errors: string[];
  /** Strings on the page that are a key and not its text. */
  raw: { where: string; text: string }[];
  steps: string[];
}

/**
 * Runs in the page: goes through the list, the diagram, the board, a detail pane, the popup of an agent
 * and the keys dialog; after each step it reads every text and every label, and reports what is a dotted key, or a key of
 * the English dictionary shown in English as itself (a Vietnamese key left as it was).
 */
const SWEEP = (lang: string) => `(async () => {
  const DICT_EN = ${JSON.stringify(DICTIONARY.en)};
  const wait = () => new Promise((resolve) => setTimeout(resolve, 60));
  while (document.documentElement.lang !== '${lang}') {
    document.getElementById('bLang').click();
    await wait();
  }
  const raw = [];
  const steps = [];
  const dotted = /^[a-z][\\w]*\\.[\\w.]+$/;
  const sweep = (step) => {
    steps.push(step);
    const seen = [];
    for (const node of document.querySelectorAll('body *')) {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) seen.push(child.textContent.trim());
      }
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = node.getAttribute(name);
        if (value) seen.push(value.trim());
      }
    }
    for (const text of seen) {
      if (text === '') continue;
      const english = '${lang}' === 'en' && Object.prototype.hasOwnProperty.call(DICT_EN, text) && DICT_EN[text] !== text && /[^\\x00-\\x7f]/.test(text);
      if (dotted.test(text) || english) raw.push({ where: step, text });
    }
  };
  await wait();
  sweep('list');
  for (const group of document.querySelectorAll('.c-gh[aria-expanded="false"]')) group.click();
  await wait();
  sweep('every group');
  document.querySelector('.row').click();
  await wait();
  sweep('flow detail');
  const agent = document.querySelector('#dock [data-agent]');
  if (agent) { agent.click(); await wait(); sweep('agent detail'); agent.click(); await wait(); }
  document.getElementById('bPlumb').click();
  await wait();
  document.querySelector('.row').click();
  await wait();
  sweep('all events');
  document.getElementById('bPlumb').click();
  await wait();
  document.getElementById('bKeys').click();
  await wait();
  sweep('keys');
  return JSON.stringify({ errors: window.__errs, raw, steps });
})()`;

describe.skipIf(!hasBrowser)(
  'the rendered page shows no raw key, in either language and theme',
  () => {
    const html = BoardPage.render({ data: busyData() }).replace(
      '<script type="application/json"',
      '<script>window.__errs=[];addEventListener("error",(e)=>__errs.push(e.message))</script><script type="application/json"',
    );

    for (const lang of ['en', 'vi']) {
      for (const dark of [false, true]) {
        test(`${lang}, ${dark ? 'dark' : 'light'}: every text and label is translated, in every view`, async () => {
          const result2 = await BrowserPage.measure<string>({
            html,
            width: 1440,
            dark,
            expression: SWEEP(lang),
          });
          const result = JSON.parse(result2) as ISweep;

          expect(result.errors).toEqual([]);
          expect(result.steps).toEqual([
            'list',
            'every group',
            'flow detail',
            'agent detail',
            'all events',
            'keys',
          ]);
          expect(result.raw).toEqual([]);
          // A browser run: under a full parallel suite it takes longer than the default five seconds.
        }, 30_000);
      }
    }
  },
);
