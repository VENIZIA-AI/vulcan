import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FlowStateRules } from '../../events/index.ts';
import { bodyOf } from '../helpers/rule-body.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(60_000);

const ROOT = join(import.meta.dir, '../../../../..');

const read = (path: string): string => {
  return readFileSync(join(ROOT, path), 'utf8');
};

const PAGE = read('docs/wiki/content/references/commands/flow.md');

const RULE = bodyOf({ id: 'V-P02-002' });

const words = (line: string): string[] => {
  return (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => {
    return word.replace(/^"|"$/g, '');
  });
};

describe('the flow page and V-P02-002 say what the code does', () => {
  test('the table of states is the list in the code', () => {
    const rows = [...PAGE.matchAll(/^\| `(\w+)` \| ([^|]+) \| (yes|no) \| (yes|no) \|$/gm)].map(
      ([, state, meaning, commit, over]) => {
        return [state, meaning, commit === 'yes', over === 'yes'];
      },
    );

    expect(rows).toEqual(
      Object.entries(FlowStateRules.OF).map(([state, rule]) => {
        return [state, rule.meaning, rule.passesCommit, rule.isClosed];
      }),
    );
  });

  test('the rule names every state, and the ones that pass a commit', () => {
    const entries = Object.entries(FlowStateRules.OF);

    expect(RULE).toContain(
      entries
        .map(([state]) => {
          return state;
        })
        .join('|'),
    );
    expect(RULE).toContain(
      `is in ${entries
        .filter(([, rule]) => {
          return rule.passesCommit;
        })
        .map(([state]) => {
          return `\`${state}\``;
        })
        .join(' or ')}`,
    );
  });

  test('every example of the page runs, in order, on a new project', () => {
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          project: { key: 'ACME' },
          events: { log: true },
        }),
      },
    });
    const examples = [...PAGE.matchAll(/```sh\n([\s\S]*?)```/g)].flatMap(([, block]) => {
      return (block ?? '').trim().split('\n');
    });
    const failed: string[] = [];

    for (const example of examples) {
      const [first, ...args] = words(example);

      expect(first).toBe('vulcan');

      const result = runCli({ args, cwd: root, env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' } });

      if (result.code !== 0) {
        failed.push(`${example} -> ${result.stderr}`);
      }
    }

    expect(examples.length).toBeGreaterThan(10);
    expect(failed).toEqual([]);
  });
});

describe('the options V-P02-002 names', () => {
  const FILL: Record<string, string> = {
    '<number>': '1',
    '<id>': 'VULZ-ACME-2',
    '<new step>': 'another',
    '<question>': 'q',
  };
  const snippets = [
    ...(RULE ?? '').matchAll(/`(?:[a-z ]+ )?(--[a-z]+(?: (?:"<[^>]+>"|<[^>]+>))?)`/g),
  ]
    .map(([, snippet]) => {
      return snippet ?? '';
    })
    .filter((snippet) => {
      return !snippet.startsWith('--flow');
    });

  test('are found in the rule', () => {
    for (const flag of ['--done', '--open', '--drop', '--step', '--top', '--after', '--end']) {
      expect(
        snippets.some((snippet) => {
          return snippet.startsWith(flag);
        }),
      ).toBe(true);
    }
  });

  test('are options of flow set, as its help lists them', () => {
    const help = runCli({ args: ['help', 'flow'], cwd: ROOT, env: hermeticEnv() }).stdout;

    for (const snippet of snippets) {
      expect(help).toContain(snippet.split(' ')[0] ?? snippet);
    }
  });

  test('each runs through the real command, in a project made for it', () => {
    const failed: string[] = [];

    for (const snippet of snippets) {
      const root = createProject({
        files: {
          '.agents/local/vulcan.manifest.json': JSON.stringify({
            project: { key: 'ACME' },
            events: { log: true },
          }),
        },
      });

      const run = (...args: string[]) => {
        return runCli({ args, cwd: root, env: { ...hermeticEnv(), VULCAN_ACTOR: 'a' } });
      };

      run('flow', 'add', '--title', 'A', '--step', 'one');
      run('flow', 'add', '--title', 'B');

      const given = words(
        snippet.replace(/<[^>]+>/g, (name) => {
          return FILL[name] ?? name;
        }),
      );
      const state = snippet.startsWith('--next') ? 'ask' : 'doing';
      const result = run('flow', 'set', 'VULZ-ACME-1', state, ...given);

      if (result.code !== 0) {
        failed.push(`${snippet} -> ${result.stderr}`);
      }
    }

    expect(failed).toEqual([]);
  });
});
