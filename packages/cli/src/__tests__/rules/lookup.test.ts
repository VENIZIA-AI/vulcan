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
  ['commit and push changes', 'V-W02-001'],
  ['run migration on database', 'V-W01-001'],
  ['install package with bunx', 'V-S01-002'],
  ['write failing test first', 'V-B03-002'],
  ['throw an error with message', 'V-C03-002'],
  ['options object parameters', 'V-C05-001'],
  ['name a class Helper or Utility', 'V-C01-001'],
  ['fetch data in useEffect', 'V-C00-002'],
  ['run tasks with limited concurrency', 'V-C00-003'],
  ['add a timeout to a call', 'V-C00-003'],
  ['fire and forget a task', 'V-C00-003'],
  ['two independent requests', 'V-C00-001'],
  // The three misses of the first blind round and the three queries of the reviewer: the descriptions of
  // V-C00-001, V-C-58 and V-C00-003 were then written for their meaning, so these are fitted, not blind.
  ['run several requests at once', 'V-C00-001'],
  ['pause code for a few seconds', 'V-C00-003'],
  ['call apis in parallel', 'V-C00-001'],
  ['concurrent fetches in a service', 'V-C00-001'],
  ['wait before retrying a request', 'V-C00-003'],
  ['business logic inside a controller handler', 'V-C04-004'],
  ['may a controller call a repository', 'V-C04-004'],
  ['who is the user inside a queue job', 'V-C00-004'],
  ['cron job for one tenant', 'V-C00-004'],
  ['rename a column without breaking the running version', 'V-C04-007'],
  ['add a required column to a table that has rows', 'V-C04-007'],
  ['drop a column that is no longer used', 'V-C04-007'],
  ['partial unique index on a table', 'V-C04-008'],
  ['add a foreign key or a check constraint', 'V-C04-008'],
  ['CREATE INDEX in a seed or data step', 'V-C04-008'],
  ['polymorphic reference to several entity types', 'V-C04-009'],
  ['several nullable id columns with an xor check', 'V-C04-009'],
  ['principalType and principalId columns', 'V-C04-009'],
  ['principalType value is the authorization subject of the model', 'V-C04-009'],
  ['status column of a model', 'V-C04-010'],
  ['which status values to use for an order', 'V-C04-010'],
  ['reuse the ignis statuses', 'V-C04-010'],
];

/** Queries written by a second agent that had read the rules' statements but not their descriptions. */
const WRITTEN_BLIND: [string, string][] = [
  ['insert rows into live table', 'V-W01-001'],
  ['bring up containers for testing', 'V-W01-002'],
  ['hardcode api key in source', 'V-S03-001'],
  ['try a cli tool once', 'V-S01-002'],
  ['check framework method signature first', 'V-P00-002'],
  ['quick helper to transform files', 'V-B02-002'],
  ['shorter name for repository variable', 'V-C08-001'],
  ['function with many positional arguments', 'V-C05-001'],
  // Written by a haiku subagent that had read only the titles and statements of V-C00-001, V-C00-002 and V-C00-003:
  // three queries of the first round, then a fresh round after the rules were rewritten (V-C-58 is gone).
  ['effect callback fetching data cleanup', 'V-C00-002'],
  ['component request stop on unmount', 'V-C00-002'],
  ['cap parallel jobs or add timeout', 'V-C00-003'],
  ['run several independent calls at the same time', 'V-C00-001'],
  ['async callback inside a React useEffect', 'V-C00-002'],
  ['using await inside a hook callback', 'V-C00-002'],
  ['cancel a fetch when the component unmounts', 'V-C00-002'],
  ['my own sleep or timeout helper', 'V-C00-003'],
  ['cap how many jobs run concurrently', 'V-C00-003'],
  ['hand-written retry with delay and timeout', 'V-C00-003'],
  // Acronyms are upper case in a name.
  ['spell http inside a class name', 'V-C08-001'],
  ['uppercase acronym in a class name', 'V-C08-001'],
  ['sql or Sql in an exported constant', 'V-C08-001'],
  ['plural of url in a function name', 'V-C08-001'],
  // Slice 4 of the layer rules: controller and lists.
  ['endpoint that returns a page of rows', 'V-C04-004'],
  ['list endpoint total in the response header', 'V-C04-004'],
  ['paginated listing response contract', 'V-C04-004'],
  ['rows plus a total for a table view', 'V-C04-004'],
  ['decorator or method call to add an endpoint', 'V-C04-004'],
  ['add a custom endpoint to a controller', 'V-C04-004'],
  // Slice 3 of the layer rules: service and errors.
  ['read an environment variable in a service', 'V-C04-005'],
  ['log an error inside a service', 'V-C04-005'],
  ['bind a repository by its class in a service', 'V-C04-005'],
  ['the code of an error the client branches on', 'V-C03-002'],
  ['generic message for an internal failure', 'V-C03-002'],
  ['an error with a status code and a message code', 'V-C03-002'],
  // Slice 2 of the layer rules: repository, transactions and migrations.
  ['run several writes in one transaction', 'V-C04-003'],
  ['lock a row for update before changing it', 'V-C04-003'],
  ['send an email only after the data is saved', 'V-C04-003'],
  ['raw sql in a transaction', 'V-C04-003'],
  ['insert many rows at once', 'V-C04-003'],
  ['regenerate a migration after editing the schema', 'V-W01-001'],
  ['repair data in batches', 'V-W01-001'],
  ['move a table and copy its data', 'V-W01-001'],
  ['seed rows that may already exist', 'V-W01-001'],
  // Slice 1 of the layer rules, written from the situation before the rule text was drafted.
  ['hide a column from api responses', 'V-C04-002'],
  ['default and maximum page size of a model', 'V-C04-002'],
  ['created and updated timestamp columns', 'V-C04-002'],
  ['status values of an entity as a const class', 'V-C04-002'],
  ['validation schema made from the table', 'V-C09-003'],
  ['request and response schema file names', 'V-C07-002'],
  ['where do the route request schemas live', 'V-C07-002'],
  ['a validation schema that repeats the table fields', 'V-C09-003'],
  ['write zod fields again for a database table', 'V-C09-003'],
  ['where to put the zod schema of a route', 'V-C07-002'],
];

const CONFIG = (opts: { packs: string[] }): string => {
  return `export default { agent: { packs: ${JSON.stringify(opts.packs)}, rules: { 'V-W02-001': 'read-only' } } };\n`;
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
    ).not.toContain('V-C01-002');
    expect(
      (withPack.data as { id: string }[]).map((hit) => {
        return hit.id;
      }),
    ).toContain('V-C01-002');
    expect(json({ root: projectOf({ packs: [] }), args: ['get', 'V-C01-002'] }).data).toEqual([]);
  });

  test('plain search keeps its answer: one line of JSON, each hit only its four fields', () => {
    const result = runCli({
      args: ['rules', 'search', 'release notes owner'],
      cwd: projectOf({ packs: [] }),
    });
    const hits: Record<string, string>[] = JSON.parse(result.stdout);

    expect(result.stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(hits[0]).toEqual({
      id: 'W-09',
      group: 'write',
      topic: 'general',
      description: 'Release notes are written by the owner',
    });

    for (const hit of hits) {
      expect(Object.keys(hit)).toEqual(['id', 'group', 'topic', 'description']);
    }
  });

  test('search --get is the plain search with each hit read the way get reads it (A6)', () => {
    const root = projectOf({ packs: ['venizia'] });
    const query = 'commit and push changes';
    const found: { id: string }[] = JSON.parse(
      runCli({ args: ['rules', 'search', query], cwd: root }).stdout,
    );
    const read: { hits: { id: string; title: string; enforcement: string; text: string }[] } =
      JSON.parse(runCli({ args: ['rules', 'search', query, '--get', '2'], cwd: root }).stdout);
    const getIds = found.slice(0, 2).map((hit) => {
      return hit.id;
    });
    const got = JSON.parse(runCli({ args: ['rules', 'get', getIds.join(',')], cwd: root }).stdout);

    expect(found.length).toBeGreaterThan(2);
    expect(read.hits).toEqual(got);
    expect(read.hits[0]?.text.length).toBeGreaterThan(100);
  });

  test('search --get of a slot rule carries its options and the chosen one', () => {
    const read: { hits: { id: string; options?: object; chosen?: string }[] } = JSON.parse(
      runCli({
        args: ['rules', 'search', 'commit and push changes', '--get', '3'],
        cwd: projectOf({ packs: [] }),
      }).stdout,
    );
    const slot = read.hits.find((hit) => {
      return hit.id === 'V-W02-001';
    });

    expect(Object.keys(slot?.options ?? {}).sort()).toEqual(['on-user-word', 'read-only']);
    expect(slot?.chosen).toBe('read-only');
  });

  test('--get asks for a whole positive number and only search takes it', () => {
    const root = projectOf({ packs: ['venizia'] });
    const badArgs = [
      ['search', 'a', '--get'],
      ['search', 'a', '--get', '0'],
      ['search', 'a', '--get', 'x'],
      ['search', 'a', '--get', '1e1'],
      ['search', 'a', '--get', '0x2'],
      ['search', 'a', '--get', ' 2'],
      ['search', 'a', '--get', '-1'],
      ['get', 'V-C01-002', '--get', '2'],
      ['list', '--get', '2'],
    ];

    for (const args of badArgs) {
      expect(runCli({ args: ['rules', ...args], cwd: root }).code, args.join(' ')).toBe(2);
    }

    expect(runCli({ args: ['rules', 'search', 'a', '--get', '12'], cwd: root }).code).toBe(0);
  });

  test('--get never reads more hits than search finds, which is at most eight', () => {
    const root = projectOf({ packs: ['venizia'] });
    const query = 'rule';
    const found: { id: string }[] = JSON.parse(
      runCli({ args: ['rules', 'search', query], cwd: root }).stdout,
    );
    const read: { hits: { id: string }[] } = JSON.parse(
      runCli({ args: ['rules', 'search', query, '--get', '50'], cwd: root }).stdout,
    );

    expect(found.length).toBe(8);
    expect(
      read.hits.map((hit) => {
        return hit.id;
      }),
    ).toEqual(
      found.map((hit) => {
        return hit.id;
      }),
    );
  });

  test('a guide is found and read only by a project that follows its pack (A5)', () => {
    const query = 'writing async code before after';

    const idsOf = (opts: { packs: string[] }): string[] => {
      const hits: { id: string }[] = JSON.parse(
        runCli({ args: ['rules', 'search', query], cwd: projectOf(opts) }).stdout,
      );

      return hits.map((hit) => {
        return hit.id;
      });
    };

    const guideOf = (opts: { packs: string[] }): { text: string }[] => {
      return JSON.parse(
        runCli({ args: ['rules', 'get', 'guide:promise-code'], cwd: projectOf(opts) }).stdout,
      );
    };

    expect(idsOf({ packs: ['venizia'] })).toContain('guide:promise-code');
    expect(idsOf({ packs: [] })).not.toContain('guide:promise-code');
    expect(guideOf({ packs: ['venizia'] })[0]?.text).toContain('Execution.withLimit');
    expect(guideOf({ packs: [] })).toEqual([]);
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
    ).toEqual(expect.arrayContaining(['V-C08-001', 'V-C08-002']));
    expect(
      naming.every((rule) => {
        return rule.topic === 'naming';
      }),
    ).toBe(true);
  });

  test('get of a slot rule lists its options and the one the project chose', () => {
    const [rule] = json({ root: projectOf({ packs: [] }), args: ['get', 'V-W02-001'] }).data as {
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
