import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigKeyOrder } from '../../config/common/index.ts';
import { ConfigFormat } from '../../config/format.ts';
import type { TConfigFormatResult } from '../../config/format.ts';
import { ConfigGroups } from '../../config/groups.ts';
import { VulcanConfigSchema } from '../../config/schema.ts';
import { WorkspaceDocs } from '../../create/workspace-docs.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG = '.configs/vulcan.config.mts';

const format = (opts: { text: string }): Promise<TConfigFormatResult> => {
  return ConfigFormat.format({ text: opts.text, root: import.meta.dir });
};

const formatted = async (opts: { text: string }): Promise<string> => {
  const result = await format(opts);

  if (!result.ok) {
    throw new Error(result.reason);
  }

  return result.text;
};

const reasonOf = async (opts: { text: string }): Promise<string> => {
  const result = await format(opts);

  return result.ok ? '' : result.reason;
};

/** The default export of `text`, run as a module. */
const load = async (opts: { text: string }): Promise<unknown> => {
  const root = createProject({ files: { 'config.mts': opts.text } });
  const module: unknown = await import(join(root, 'config.mts'));

  return typeof module === 'object' && module !== null && 'default' in module
    ? module.default
    : undefined;
};

const OUT_OF_ORDER = `import type { VulcanConfigType } from '@venizia/vulcan';

const extra = ['a'];

export default {
  // The colour of the pages.
  theme: { accent: '#8a5a20' }, // trailing note
  remove: { 'atlas.sources': ['vulcan'] },
  custom: 1,
  /**
   * The agents.
   */
  agents: ['claude'],

  // Release order.
  packages: [
    { dir: 'okf', name: '@venizia/vulcan-okf' },
  ],
  later: extra,
  'name': 'demo' // no comma
} satisfies VulcanConfigType;
`;

describe('ConfigFormat.format', () => {
  test('moves each key with its comments into the canonical order, unknown keys before remove', async () => {
    const result = await format({ text: OUT_OF_ORDER });

    expect(result.ok && result.keys).toEqual([
      'name',
      'agents',
      'packages',
      'theme',
      'custom',
      'later',
      'remove',
    ]);
    expect(result.ok && result.moved).toEqual(['name', 'agents', 'packages', 'remove']);
    await expect(formatted({ text: OUT_OF_ORDER })).resolves
      .toBe(`import type { VulcanConfigType } from '@venizia/vulcan';

const extra = ['a'];

export default {
  'name': 'demo', // no comma
  /**
   * The agents.
   */
  agents: ['claude'],

  // Release order.
  packages: [
    { dir: 'okf', name: '@venizia/vulcan-okf' },
  ],
  // The colour of the pages.
  theme: { accent: '#8a5a20' }, // trailing note
  custom: 1,
  later: extra,
  remove: { 'atlas.sources': ['vulcan'] }
} satisfies VulcanConfigType;
`);
  });

  test('the formatted config is the same object, and formatting it again changes nothing', async () => {
    const once = await formatted({ text: OUT_OF_ORDER });

    const after = await load({ text: once });
    const before = await load({ text: OUT_OF_ORDER });

    expect(after).toEqual(before);
    await expect(formatted({ text: once })).resolves.toBe(once);
    await expect(format({ text: once })).resolves.toMatchObject({ ok: true, moved: [] });
  });

  test('a file in order comes back unchanged, byte for byte, even on one line', async () => {
    const text = "export default { name: 'demo', rules: {}, remove: {} } as const;\n";

    await expect(format({ text })).resolves.toEqual({
      ok: true,
      text,
      keys: ['name', 'rules', 'remove'],
      moved: [],
    });
  });

  test('reads the object through as const, parentheses and defineConfig, keeps CRLF line ends and a last key without a comma', async () => {
    await expect(
      formatted({ text: 'export default ({\n  rules: {},\n  name: "x",\n} as const);\n' }),
    ).resolves.toBe('export default ({\n  name: "x",\n  rules: {},\n} as const);\n');
    await expect(
      formatted({
        text: "import { defineConfig } from '@venizia/vulcan';\nexport default defineConfig({\r\n  rules: {},\r\n  name: 'x'\r\n});\r\n",
      }),
    ).resolves.toBe(
      "import { defineConfig } from '@venizia/vulcan';\nexport default defineConfig({\r\n  name: 'x',\r\n  rules: {}\r\n});\r\n",
    );
  });

  test('keeps a comment before the closing brace where it is', async () => {
    await expect(
      formatted({ text: 'export default {\n  rules: {},\n  name: "x",\n  // end\n};\n' }),
    ).resolves.toBe('export default {\n  name: "x",\n  rules: {},\n  // end\n};\n');
  });

  test('refuses a spread, a computed key, a default export that is not an object, and keys sharing a line', async () => {
    const spreading = await reasonOf({
      text: 'const base = {};\nexport default {\n  ...base,\n  name: "x",\n};\n',
    });

    expect(spreading).toContain('.configs/vulcan.config.mts line 3: the object has a spread');
    expect(spreading).not.toContain('base');
    await expect(
      reasonOf({ text: "export default {\n  ['na' + 'me']: 'x',\n};\n" }),
    ).resolves.toContain('computed key');
    await expect(
      reasonOf({ text: 'const config = {};\nexport default config;\n' }),
    ).resolves.toContain('not an object literal');
    await expect(reasonOf({ text: 'export const config = {};\n' })).resolves.toContain(
      'no `export default`',
    );
    const shared = await reasonOf({ text: 'export default {\n  rules: {}, name: "x",\n};\n' });

    expect(shared).toContain('.configs/vulcan.config.mts line 2: a key shares its line with');
    expect(shared).not.toContain('rules');
    await expect(
      reasonOf({ text: 'export default { rules: {}, name: "x" };\n' }),
    ).resolves.toContain('the line of `{`');
  });

  test('every key of the order is a key of the config schema', () => {
    const schemaKeys = Object.keys(VulcanConfigSchema.shape);

    expect(
      [...ConfigKeyOrder.KEYS, ConfigKeyOrder.LAST].filter((key) => {
        return !schemaKeys.includes(key);
      }),
    ).toEqual([]);
  });

  test('the config vulcan project init writes is in order', async () => {
    const files = WorkspaceDocs.renderSplitConfig({
      project: 'demo',
      key: 'DEMO',
      block: { layout: {}, packages: [], presets: [], sources: [] },
    });

    expect(
      files.map((file) => {
        return file.path;
      }),
    ).toContain('.configs/vulcan/project.mts');

    const configFiles = files.filter((entry) => {
      return entry.path === '.configs/vulcan.config.mts';
    });

    for (const file of configFiles) {
      await expect(format({ text: file.content }), file.path).resolves.toMatchObject({
        ok: true,
        moved: [],
      });
    }
  });
});

describe('vulcan config format', () => {
  test('--check exits 1 and names the keys that move; format writes the file; then --check passes', async () => {
    const root = createProject({ files: { [CONFIG]: OUT_OF_ORDER } });
    const check = runCli({ args: ['config', 'format', '--check'], cwd: root });

    expect(check.code).toBe(1);
    expect(check.stderr).toContain('4 key(s) out of order: name, agents, packages, remove');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(OUT_OF_ORDER);

    const written = runCli({ args: ['config', 'format'], cwd: root });

    expect(written.code).toBe(0);
    const expected = await formatted({ text: OUT_OF_ORDER });

    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(expected);
    expect(runCli({ args: ['config', 'format', '--check'], cwd: root }).code).toBe(0);
  });

  test('exits 2 on a config it cannot order, on no config and on an unknown argument', () => {
    const spread = createProject({
      files: { [CONFIG]: 'const base = {};\nexport default {\n  ...base,\n};\n' },
    });
    const refused = runCli({ args: ['config', 'format'], cwd: spread });

    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('cannot order the keys');
    expect(runCli({ args: ['config', 'format'], cwd: createProject({ files: {} }) }).code).toBe(2);
    expect(runCli({ args: ['config', 'format', '--fix'], cwd: spread }).code).toBe(2);
    expect(runCli({ args: ['config', 'format', '--check', '--check'], cwd: spread }).code).toBe(2);
  });

  test('the doctor notes a config out of order, and says nothing of one in order', async () => {
    const config = (opts: { text: string }) => {
      return createProject({ files: { [CONFIG]: opts.text } });
    };

    const notes = async (opts: { root: string }) => {
      const all = await DoctorRunner.runNotes({ root: opts.root, env: {} });

      return all.filter((note) => {
        return note.check === 'config-order';
      });
    };

    const outOfOrder = await notes({
      root: config({ text: "export default {\n  agent: {},\n  project: { name: 'demo' },\n};\n" }),
    });

    expect(
      outOfOrder.map((note) => {
        return note.message;
      }),
    ).toEqual([
      '1 key(s) out of the canonical order (project): run `bun node_modules/.bin/vulcan config format`',
    ]);
    const result = await notes({
      root: config({ text: "export default {\n  project: { name: 'demo' },\n  agent: {},\n};\n" }),
    });
    expect(result).toEqual([]);
  });
});

describe('a grouped file', () => {
  const GROUPED = [
    'export default {',
    '  // The tools.',
    '  knowledge: {',
    '    atlas: { prebuilt: false },',
    "    bundle: '.agents/knowledge', // where",
    '    okf: {},',
    '  },',
    '  common: {',
    '    remove: {},',
    '    theme: {},',
    '  },',
    '  agent: {',
    '    claude: {},',
    "    list: ['claude'],",
    '  },',
    '  project: {',
    "    key: 'A',",
    "    name: 'a',",
    '  },',
    '  guard: { outside: "deny", asks: "ask" },',
    '};',
    '',
  ].join('\n');

  test('its groups and the keys inside each are put in order, with their comments', async () => {
    const result = await format({ text: GROUPED });

    expect(result.ok).toBe(true);
    expect(result.ok ? result.keys : []).toEqual([
      'project',
      'agent',
      'guard',
      'knowledge',
      'common',
    ]);

    const text = result.ok ? result.text : '';

    expect(text.indexOf("name: 'a'")).toBeLessThan(text.indexOf("key: 'A'"));
    expect(text.indexOf('list:')).toBeLessThan(text.indexOf('claude: {}'));
    expect(text.indexOf("bundle: '.agents/knowledge', // where")).toBeLessThan(
      text.indexOf('okf:'),
    );
    expect(text.indexOf('okf:')).toBeLessThan(text.indexOf('atlas:'));
    expect(text.indexOf('theme: {}')).toBeLessThan(text.indexOf('remove: {}'));
    expect(text).toContain('// The tools.\n  knowledge: {');
    // `guard` keeps its keys as written.
    expect(text).toContain('guard: { outside: "deny", asks: "ask" }');
  });

  test('it is in order after the format, and the moved keys are named by their group', async () => {
    const first = await format({ text: GROUPED });
    const text = first.ok ? first.text : '';

    await expect(format({ text })).resolves.toMatchObject({ ok: true, moved: [] });
    expect(first.ok ? first.moved : []).toEqual(
      expect.arrayContaining(['project.name', 'agent.list', 'knowledge.atlas', 'common.theme']),
    );
  });

  test('a group that is a module or a variable is left as it is; a spread in a group is refused with the group named', async () => {
    const module =
      'export default {\n  common,\n  agent: claude,\n  project: {\n    name: "a",\n    key: "A",\n  },\n};\n';
    const spread = 'export default {\n  project: {\n    key: "A",\n    ...rest,\n  },\n};\n';

    await expect(reasonOf({ text: module })).resolves.toBe('');
    await expect(formatted({ text: module })).resolves.toContain('agent: claude');
    await expect(
      reasonOf({ text: 'export default {\n  project: { key: "A", name: "a" },\n};\n' }),
    ).resolves.toContain(
      'in `project`: .configs/vulcan.config.mts: the first key is on the line of `{`',
    );
    await expect(reasonOf({ text: spread })).resolves.toContain('in `project`');
    await expect(reasonOf({ text: spread })).resolves.toContain('spread');
  });

  test('a refusal inside a group names the file and the group, but no line: the top keys have moved by then', async () => {
    const text =
      'export default {\n  agent: {\n    list: [],\n  },\n  project: {\n    key: "A",\n    ...rest,\n  },\n};\n';
    const reason = await reasonOf({ text });

    expect(reason).toContain('in `project`: .configs/vulcan.config.mts: the object has a spread');
    expect(reason).not.toMatch(/ line \d/);
  });

  test('the inner orders list every key of every group, and nothing the group does not have', () => {
    const schema = VulcanConfigSchema.shape;
    const knowledge = [
      ...Object.keys(
        (schema.knowledge as unknown as { def: { innerType: { shape: object } } }).def.innerType
          .shape,
      ),
      'okf',
      'atlas',
    ].sort();

    expect([...(ConfigKeyOrder.INNER['knowledge'] ?? [])].sort()).toEqual(knowledge);
    expect(ConfigKeyOrder.INNER['project']).toEqual([
      'name',
      'key',
      'layout',
      'packages',
      'presets',
    ]);
    expect([...(ConfigKeyOrder.INNER['agent'] ?? [])].sort()).toEqual(
      Object.keys(ConfigGroups.GROUPS['agent'] ?? {}).sort(),
    );
    expect([...ConfigKeyOrder.GROUPS]).toEqual(ConfigGroups.names());
  });

  test('a board holding old page keys is flat by the same rule the loader uses', () => {
    const value = { project: {}, board: { owner: 'Ana', title: 'Demo' } };

    expect(ConfigGroups.isFlat({ value })).toBe(true);
    expect(
      ConfigKeyOrder.isFlatShape({ keys: Object.keys(value), boardKeys: ['owner', 'title'] }),
    ).toBe(true);
  });
});

describe('doctor and a grouped file', () => {
  test('an out-of-order grouped file is named once with its group keys; an in-order one is quiet', async () => {
    const out = createProject({
      files: {
        [CONFIG]:
          "export default {\n  agent: {\n    claude: {},\n    list: ['claude'],\n  },\n};\n",
      },
    });
    const ok = createProject({
      files: {
        [CONFIG]:
          "export default {\n  agent: {\n    list: ['claude'],\n    claude: {},\n  },\n};\n",
      },
    });

    const messages = async (root: string): Promise<string[]> => {
      const notes = await DoctorRunner.runNotes({ root, env: {} });

      return notes
        .filter((note) => {
          return note.check === 'config-order';
        })
        .map((note) => {
          return note.message;
        });
    };

    const result = await messages(out);
    expect(result[0]).toContain('agent.list');
    const result2 = await messages(ok);
    expect(result2).toEqual([]);
  });
});
