import { RulesCorpus } from '@venizia/vulcan-atlas';
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const SHIPPED = join(BASE_DIRECTORY, 'rules');
const TOP = 3;

/** Queries written for this test by the author of the descriptions: a situation and the rule that answers it. */
const WRITTEN_WITH_THE_DESCRIPTIONS: [string, string][] = [
  ['commit and push changes', 'V-W-01'],
  ['run migration on database', 'V-W-02'],
  ['install package with bunx', 'V-S-08'],
  ['write failing test first', 'V-B-04'],
  ['throw an error with message', 'V-C-23'],
  ['options object parameters', 'V-C-02'],
  ['name a class Helper or Utility', 'V-C-21'],
];

/** Queries written by a second agent that had read the rules' statements but not their descriptions. */
const WRITTEN_BLIND: [string, string][] = [
  ['insert rows into live table', 'V-W-02'],
  ['bring up containers for testing', 'V-W-03'],
  ['hardcode api key in source', 'V-S-01'],
  ['try a cli tool once', 'V-S-08'],
  ['check framework method signature first', 'V-P-07'],
  ['quick helper to transform files', 'V-B-09'],
  ['shorter name for repository variable', 'V-C-04'],
  ['function with many positional arguments', 'V-C-02'],
];

const CONFIG = (opts: { packs: string[] }): string => {
  return `export default { agent: { packs: ${JSON.stringify(opts.packs)}, rules: { 'V-W-01': 'read-only' } } };\n`;
};

const RULE = (opts: { id: string; text: string }): string => {
  return `---\nid: ${opts.id}\ntitle: "A project rule"\ndescription: "Release notes are written by the owner"\ngroup: write\ntopic: general\n---\n\n# A project rule\n\n${opts.text}\n`;
};

const projectOf = (opts: { packs: string[] }): string => {
  return createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG(opts),
      '.agents/rules/write/general/W-09.md': RULE({
        id: 'W-09',
        text: 'Release notes are written by the owner.',
      }),
    },
  });
};

const json = (opts: {
  root: string;
  args: string[];
}): { code: number; data: unknown; raw: string } => {
  const result = runCli({ args: ['rules', ...opts.args], cwd: opts.root });

  return {
    code: result.code,
    raw: result.stdout,
    data: result.code === 0 ? JSON.parse(result.stdout) : undefined,
  };
};

describe.each([
  ['written with the descriptions', WRITTEN_WITH_THE_DESCRIPTIONS],
  ['written blind', WRITTEN_BLIND],
])('rules search finds the right rule, queries %s (A4)', (_name, queries) => {
  test.each(queries)('"%s" finds %s in the top 3', (query, id) => {
    const ids = RulesCorpus.search({
      root: BASE_DIRECTORY,
      packs: ['venizia'],
      shipped: SHIPPED,
      query,
    }).map((hit) => {
      return hit.id;
    });

    expect(ids.slice(0, TOP), query).toContain(id);
  });
});

describe('rules search, get and list follow what the project follows (A5, A6, A12)', () => {
  test('a project without the venizia pack gets no rule of the pack, and a project with it does', () => {
    const without = json({
      root: projectOf({ packs: [] }),
      args: ['search', 'abstract class interface'],
    });
    const withPack = json({
      root: projectOf({ packs: ['venizia'] }),
      args: ['search', 'abstract class interface'],
    });

    expect(
      (without.data as { id: string }[]).map((hit) => {
        return hit.id;
      }),
    ).not.toContain('V-C-22');
    expect(
      (withPack.data as { id: string }[]).map((hit) => {
        return hit.id;
      }),
    ).toContain('V-C-22');
    expect(json({ root: projectOf({ packs: [] }), args: ['get', 'V-C-22'] }).data).toEqual([]);
  });

  test('a rule of the project is found, listed and read in both', () => {
    for (const packs of [[], ['venizia']]) {
      const root = projectOf({ packs });
      const found = json({ root, args: ['search', 'release notes owner'] }).data as {
        id: string;
      }[];
      const listed = json({ root, args: ['list', '--group', 'write'] }).data as { id: string }[];
      const read = json({ root, args: ['get', 'W-09'] }).data as { id: string; text: string }[];

      expect(found[0]?.id).toBe('W-09');
      expect(
        listed.map((rule) => {
          return rule.id;
        }),
      ).toContain('W-09');
      expect(read[0]?.text).toContain('Release notes are written by the owner.');
    }
  });

  test('the answer is valid JSON, at most eight hits, each under 300 bytes', () => {
    const root = projectOf({ packs: ['venizia'] });
    const [first = ''] = WRITTEN_BLIND;

    expect(Array.isArray(json({ root, args: ['search', first[0] ?? ''] }).data)).toBe(true);

    for (const [query] of [...WRITTEN_WITH_THE_DESCRIPTIONS, ...WRITTEN_BLIND]) {
      const hits = RulesCorpus.search({ root, packs: ['venizia'], shipped: SHIPPED, query });

      expect(hits.length).toBeLessThanOrEqual(8);

      for (const hit of hits) {
        expect(JSON.stringify(hit).length).toBeLessThan(300);
      }
    }
  });

  test('list narrows by group and topic, in the order of the IDs', () => {
    const root = projectOf({ packs: ['venizia'] });
    const security = json({ root, args: ['list', '--group', 'security'] }).data as {
      id: string;
      group: string;
    }[];
    const naming = json({ root, args: ['list', '--topic', 'naming'] }).data as {
      id: string;
      topic: string;
    }[];

    expect(security.length).toBeGreaterThan(3);
    expect(
      security.every((rule) => {
        return rule.group === 'security';
      }),
    ).toBe(true);
    expect(
      security.map((rule) => {
        return rule.id;
      }),
    ).toEqual(
      [
        ...security.map((rule) => {
          return rule.id;
        }),
      ].sort(),
    );
    expect(
      naming.map((rule) => {
        return rule.id;
      }),
    ).toEqual(expect.arrayContaining(['V-C-04', 'V-C-07']));
    expect(
      naming.every((rule) => {
        return rule.topic === 'naming';
      }),
    ).toBe(true);
  });

  test('get of a slot rule lists its options and the one the project chose', () => {
    const [rule] = json({ root: projectOf({ packs: [] }), args: ['get', 'V-W-01'] }).data as {
      options: Record<string, string>;
      chosen: string;
    }[];

    expect(Object.keys(rule?.options ?? {}).sort()).toEqual(['on-user-word', 'read-only']);
    expect(rule?.chosen).toBe('read-only');
  });

  test('a project with the old rules file and no rules folder is told to run the codemod', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': CONFIG({ packs: [] }),
        '.agents/rules.md': '# Rules\n',
      },
    });
    const result = runCli({ args: ['rules', 'list'], cwd: root });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toBeArray();
    expect(result.stderr).toContain('rules-tree');
    expect(runCli({ args: ['rules', 'list'], cwd: projectOf({ packs: [] }) }).stderr).not.toContain(
      'rules-tree',
    );
  });

  test('bad arguments exit 2 with the usage', () => {
    const root = projectOf({ packs: [] });

    for (const args of [
      [],
      ['search'],
      ['search', 'a', 'b'],
      ['get'],
      ['find', 'x'],
      ['list', 'extra'],
    ]) {
      const result = runCli({ args: ['rules', ...args], cwd: root });

      expect(result.code, args.join(' ')).toBe(2);
    }
  });
});
