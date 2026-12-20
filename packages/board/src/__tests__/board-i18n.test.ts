import { afterAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { line, sampleLines } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { EventLog } from '../../../cli/src/events/index.ts';
import { BoardPage } from '../page/page.ts';
import { BoardStateWords, BoardTables } from '../ui/common/constants.ts';
import { DICTIONARY } from '../ui/i18n/dictionary.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { sampleData } from './sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => {
  return BrowserPage.close();
});

const UI = join(import.meta.dir, '..', 'ui');

const sources = (opts: { folder: string }): string[] => {
  return readdirSync(opts.folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(opts.folder, entry.name);

    if (entry.isDirectory()) {
      return sources({ folder: path });
    }

    return /\.tsx?$/.test(entry.name) && entry.name !== 'dictionary.ts'
      ? [readFileSync(path, 'utf8')]
      : [];
  });
};

/** The families of the page's keys: a dotted literal of any other family is a key nobody checks. */
const PREFIXES = [
  'ag',
  'ci',
  'col',
  'dt',
  'fl',
  'ft',
  'hd',
  'it',
  'k',
  'ky',
  'lang',
  'live',
  'ly',
  'ms',
  'nd',
  'nw',
  'sm',
  'sp',
  'st',
  'tab',
  'tk',
  'tl',
  'wk',
];

/** Quoted text that is no word of the page: the names the language picker gives each language in its own tongue. */
const NOT_WORDS = new Set(['Tiếng Việt']);

const VIETNAMESE = /[À-ỹ]/;

/**
 * Every dotted key the page asks for: every quoted `'x.y'` (a `t('x.y')`, a branch of a ternary, a word of a table),
 * and every key of a family built from a name (`t(\`live.${state}\`)` asks for each `live.*`).
 */
const keysUsed = (): string[] => {
  const code = sources({ folder: UI }).join('\n');
  const found = new Set<string>();

  const keyMatches = code.matchAll(/'([a-z]+\.[A-Za-z][\w.]*)'/g);

  for (const match of keyMatches) {
    found.add(match[1]);
  }

  const familyMatches = code.matchAll(/\bt\(`([a-z]+)\.\$\{/g);

  for (const match of familyMatches) {
    const family = Object.keys(DICTIONARY.en).filter((one) => {
      return one.startsWith(`${match[1]}.`);
    });

    // A family with no key would print the key built from the name.
    found.add(family.length === 0 ? `${match[1]}.*` : family[0]);

    for (const key of family) {
      found.add(key);
    }
  }

  return [...found].sort();
};

/**
 * The Vietnamese source text the page translates: every quoted Vietnamese text in its code (a `t('…')` or a word of a
 * table such as `BoardTables.KIND_TEXT`), and the words of its tables.
 */
const sourceTextUsed = (): string[] => {
  const code = sources({ folder: UI }).join('\n');
  const words = [
    ...[...code.matchAll(/'([^'\n]+)'/g)].map((match) => {
      return match[1];
    }),
    ...Object.values(BoardTables.KIND_TEXT),
    ...Object.values(BoardStateWords.WORD),
  ];

  return [
    ...new Set(
      words.filter((word) => {
        return VIETNAMESE.test(word) && !NOT_WORDS.has(word);
      }),
    ),
  ].sort();
};

describe('the keys of the page are all defined', () => {
  test('every dotted key it asks for is of a known family and has an English and a Vietnamese text', () => {
    const keys = keysUsed();

    expect(keys.length).toBeGreaterThan(10);

    for (const key of keys) {
      expect(PREFIXES, `family of ${key}`).toContain(key.split('.')[0]);
      expect(key in DICTIONARY.en, `English text of ${key}`).toBe(true);
      expect(key in DICTIONARY.vi, `Vietnamese text of ${key}`).toBe(true);
    }
  });

  test('every Vietnamese source text it shows has an English text', () => {
    const words = sourceTextUsed();

    expect(words.length).toBeGreaterThan(10);

    for (const word of words) {
      expect(word in DICTIONARY.en, `English text of ${JSON.stringify(word)}`).toBe(true);
    }
  });
});

describe('the page before any script runs (a viewer without scripts, or a script that stops early)', () => {
  const page = (): string => {
    return BoardPage.render({ data: sampleData({ base: Date.now() - 60 * 60_000 }) });
  };

  const markup = (): string => {
    return page()
      .split('<body>')[1]
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<style[\s\S]*?<\/style>/g, '');
  };

  test('no text and no label is a dotted key', () => {
    const texts = [...markup().matchAll(/>([^<>]+)</g)]
      .map((match) => {
        return match[1].trim();
      })
      .filter((text) => {
        return text !== '';
      });
    const labels = [
      ...markup().matchAll(/(?<![-\w])(?:aria-label|title|placeholder|alt)="([^"]*)"/g),
    ].map((match) => {
      return match[1];
    });

    expect(
      [...texts, ...labels].filter((text) => {
        return /^[a-z]\w*\.[\w.]+$/.test(text);
      }),
    ).toEqual([]);
  });

  test('the text is the English one, not the Vietnamese key it is looked up by', () => {
    const texts = [...markup().matchAll(/>([^<>]+)</g)].map((match) => {
      return match[1].trim();
    });
    const labels = [
      ...markup().matchAll(/(?<![-\w])(?:aria-label|title|placeholder|alt)="([^"]*)"/g),
    ].map((match) => {
      return match[1];
    });

    expect(
      [...texts, ...labels].filter((text) => {
        return /[À-ỹ]/.test(text);
      }),
    ).toEqual([]);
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

  // F-8 carries the tokens of an agent and its sub-agent.
  for (const agent of [undefined, 'Explore']) {
    lines.push(
      EventLog.build({
        type: 'usage',
        summary: 'tokens',
        actor: 'pnt-b-1',
        source: 'claude-hook',
        flowId: 'F-8',
        usage: {
          model: 'claude-sonnet-5-5',
          ...(agent === undefined ? {} : { agent }),
          input: 12,
          output: 4210,
          cacheRead: 1_234_567,
          cacheWrite: 89,
          thinking: 1000,
        },
        mark: { offset: 1 },
        now: base + 26 * 60_000,
      }),
    );
  }

  const log = FlowFold.fromLog({ events: lines });
  const { flows, decisions } = FlowFold.fold({ events: log.events, owner: 'Ana' });

  // Three real flows carry what the panel prints: lists, apps, a tracker id and due days overdue, soon and far. F-8
  // asks the owner and has the tokens too, so its panel shows every block.
  const day = (offset: number): string => {
    return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  };

  [
    { id: 'F-8', offset: -2 },
    { id: 'F-1', offset: 1 },
    { id: 'F-6', offset: 30 },
  ].forEach((entry, index) => {
    return Object.assign(
      flows.find((flow) => {
        return flow.id === entry.id;
      }) ?? {},
      {
        steps: [
          { text: 'first', done: true },
          { text: 'second', done: false },
        ],
        checks: [{ text: 'a check', done: false }],
        apps: ['web', 'admin'],
        due: day(entry.offset),
        tracker: `TRK-${index + 1}`,
        next: 'agent-a checks it. Then the owner closes it.',
      },
    );
  });

  return {
    ...sampleData({ base }),
    flows: flows.map((flow) => {
      return log.tokens[flow.id] === undefined ? flow : { ...flow, tokens: log.tokens[flow.id] };
    }),
    decisions,
    agents: log.agents,
    roles: { 'pnt-a-1': 'Backend' },
  };
};

interface ISweep {
  errors: string[];
  /** The steps that did not open: a step that shows nothing new checks nothing. */
  missing: string[];
  /** Strings on the page that are a key and not its text. */
  raw: { where: string; text: string }[];
  steps: string[];
}

/**
 * Runs in the page: switches to the language, then goes through the list, each tab, the panel of a flow with all its
 * events and its API fields, a need of the strip and a line of the ticker. After each step it reads every text and
 * every label, hidden ones too, and reports what is a dotted key, or a Vietnamese key shown as itself in English.
 */
const SWEEP = (opts: { lang: string }) => {
  return `(async () => {
  localStorage.clear();
  ${BoardTestPage.READY}
  const DICT_EN = ${JSON.stringify(DICTIONARY.en)};
  const missing = [];
  const raw = [];
  const steps = [];
  if (document.documentElement.lang !== '${opts.lang}') {
    document.getElementById('bLang').click();
    for (let i = 0; i < 80 && document.documentElement.lang !== '${opts.lang}'; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    ${BoardTestPage.SETTLE}
    ${BoardTestPage.READY}
  }
  if (document.documentElement.lang !== '${opts.lang}') missing.push('html[lang="${opts.lang}"]');
  const click = async (selector) => {
    const node = document.querySelector(selector);
    if (node === null) { missing.push(selector); return; }
    node.click();
    ${BoardTestPage.SETTLE}
  };
  const present = (selector) => { if (document.querySelector(selector) === null) missing.push(selector); };
  const dotted = /^[a-z][\\w]*\\.[\\w.]+$/;
  const sweep = (step) => {
    steps.push(step);
    const seen = [];
    // The names of the API fields are the provider's own words, shown as they are.
    for (const node of document.querySelectorAll('body *:not(dl.api dt)')) {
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
      const english = '${opts.lang}' === 'en' && Object.prototype.hasOwnProperty.call(DICT_EN, text) && DICT_EN[text] !== text && /[^\\x00-\\x7f]/.test(text);
      if (dotted.test(text) || english) raw.push({ where: step, text });
    }
  };
  sweep('list');
  for (const tab of ['running', 'paused', 'todo', 'done']) {
    await click('#tab-' + tab);
    present('#tab-' + tab + '[aria-selected="true"]');
    sweep('tab ' + tab);
  }
  await click('#tab-running');
  await click('.row[data-id="F-8"] .rowbtn');
  present('#detail:not([hidden]) #dBody');
  sweep('flow detail');
  await click('#detail .d-all');
  present('#detail .d-all[aria-expanded="true"]');
  present('#detail .evs .el');
  sweep('all events');
  await click('#detail .d-fields');
  present('#detail .fields dl.api');
  sweep('API fields');
  present('#strip li.sc.ask');
  await click('#strip li.sc .t');
  present('#detail:not([hidden]) #dBody');
  sweep('needs strip');
  present('#tick .tl li');
  await click('#tick .tl li button:not([disabled])');
  present('#detail:not([hidden]) #dBody');
  sweep('ticker');
  return JSON.stringify({ errors: window.__errs, missing, raw, steps });
})()`;
};

describe.skipIf(!hasBrowser)(
  'the rendered page shows no raw key, in either language and theme',
  () => {
    /** The browser keeps the storage of earlier pages: it is emptied before the page's scripts read it. */
    const html = BoardTestPage.fresh({ data: busyData() });

    for (const lang of ['en', 'vi']) {
      for (const dark of [false, true]) {
        test(`${lang}, ${dark ? 'dark' : 'light'}: every text and label is translated, in every view`, async () => {
          const raw = await BrowserPage.measure<string>({
            html,
            width: 1440,
            dark,
            expression: SWEEP({ lang }),
          });
          const result: ISweep = JSON.parse(raw);

          expect(result.errors).toEqual([]);
          expect(result.missing).toEqual([]);
          expect(result.steps).toEqual([
            'list',
            'tab running',
            'tab paused',
            'tab todo',
            'tab done',
            'flow detail',
            'all events',
            'API fields',
            'needs strip',
            'ticker',
          ]);
          expect(result.raw).toEqual([]);
          // A browser run: under a full parallel suite it takes longer than the default five seconds.
        }, 30_000);
      }
    }
  },
);
