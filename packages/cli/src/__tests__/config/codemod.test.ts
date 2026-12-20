import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ConfigCodemod } from '../../config/codemod.ts';
import type { IFileChange, TCodemodResult } from '../../config/common/index.ts';
import { ConfigFormat } from '../../config/format.ts';
import { ConfigLoader } from '../../config/loader.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG = '.configs/vulcan.config.mts';

/** A flat single-file config with a comment on most keys, a one-line object, a nested remove, and every section that moves. */
const FLAT = `import type { VulcanConfig } from '@venizia/vulcan';

export default {
  // The tools.
  project: { key: 'DEMO' },
  name: 'demo',
  agents: ['claude'], // the agents
  rules: { 'V-W02-001': 'on-user-word' },
  packs: ['venizia'],
  board: {
    // The page.
    owner: 'Owner',
    title: 'Demo Board',
  },
  events: { hooks: { use: true } },
  knowledge: {
    bundle: '.agents/knowledge',
    // The changelog folder.
    changelogs: 'docs/changelogs',
  },
  okf: { brand: 'Demo' },
  atlas: {
    prebuilt: false,
  },
  doctor: {
    privateValues: { acknowledged: [] },
  },
  guard: {
    outside: 'deny',
  },
  theme: { accent: '#8a5a20', accentDark: '#dead6a' },
  local: { autoClean: false },
  remove: { 'atlas.sources': ['x'] },
} satisfies VulcanConfig;
`;

const files = (
  opts: Record<string, string>,
): { root: string; read: (path: string) => string | undefined } => {
  const root = createProject({ files: opts });

  return {
    root,
    read: (path) => {
      return existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined;
    },
  };
};

const apply = (opts: { root: string; changes: IFileChange[] }): void => {
  for (const change of opts.changes) {
    const path = join(opts.root, change.path);

    if (change.text === undefined) {
      rmSync(path, { force: true });
    } else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, change.text);
    }
  }
};

const ok = async (
  answer: TCodemodResult | Promise<TCodemodResult>,
): Promise<{ changes: IFileChange[]; notes: string[] }> => {
  const result = await answer;

  if (!result.ok) {
    throw new Error(result.reason);
  }

  return result;
};

const textOf = (opts: { changes: IFileChange[]; path: string }): string => {
  return (
    opts.changes.find((change) => {
      return change.path === opts.path;
    })?.text ?? ''
  );
};

/** The resolved config the loader makes of the files under `root`, as JSON text. */
const loaded = async (root: string): Promise<string> => {
  const result = await ConfigLoader.load({ root, isLenient: true });

  if (!result.ok) {
    throw new Error(result.error);
  }

  return JSON.stringify(result.config);
};

describe('config-groups: a flat single file to groups', () => {
  test('every key lands in its group, in order, with its comments, and the file loads to the same config', async () => {
    const before = files({ [CONFIG]: FLAT, 'package.json': '{}' });
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));
    const text = textOf({ changes, path: CONFIG });

    expect(
      changes.map((change) => {
        return change.path;
      }),
    ).toEqual([CONFIG]);
    expect(text).toContain("name: 'demo',\n    // The tools.\n    key: 'DEMO',");
    expect(text).toContain("list: ['claude'], // the agents");
    expect(text).toContain('page: {\n      // The page.\n      owner');
    expect(text).toContain("remove: { 'knowledge.atlas.sources': ['x'] }");
    expect(text).toContain('// The changelog folder.\n    changelogs');
    expect(text.indexOf('project: {')).toBeLessThan(text.indexOf('agent: {'));
    expect(text.indexOf('guard: {')).toBeLessThan(text.indexOf('board: {'));
    expect(text.indexOf('check: {')).toBeLessThan(text.indexOf('common: {'));
    expect(text.indexOf('name:')).toBeLessThan(text.indexOf('key:'));

    // The result is what `config format` would write already.
    await expect(ConfigFormat.format({ text, root: before.root })).resolves.toMatchObject({
      ok: true,
      moved: [],
    });

    apply({ root: before.root, changes });

    const flat = files({ [CONFIG]: FLAT, 'package.json': '{}' });

    const result = await loaded(before.root);
    const expected = await loaded(flat.root);

    expect(result).toBe(expected);
  });

  test('the result is in the canonical order and a second run changes nothing', async () => {
    const before = files({ [CONFIG]: FLAT });
    const first = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));

    apply({ root: before.root, changes: first.changes });

    const second = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));

    expect(second.changes).toEqual([]);
    expect(second.notes[0]).toContain('in groups already');
  });

  test('a file with no config, or an empty one, has nothing to do', async () => {
    const missing = await ok(
      ConfigCodemod.run({
        root: '/x',
        read: () => {
          return undefined;
        },
      }),
    );
    const empty = await ok(
      ConfigCodemod.run({
        root: '/x',
        read: () => {
          return 'export default {\n};\n';
        },
      }),
    );

    expect(missing.changes).toEqual([]);
    expect(empty.changes).toEqual([]);
  });

  test('a one-line group is opened; a comment inside one is refused', async () => {
    const inline = await ok(
      ConfigCodemod.run({
        root: '/x',
        read: () => {
          return "export default {\n  project: { key: 'A' },\n  agents: ['claude'],\n};\n";
        },
      }),
    );

    expect(textOf({ changes: inline.changes, path: CONFIG })).toContain(
      "project: {\n    key: 'A',\n  },",
    );

    const commented = await ConfigCodemod.run({
      root: '/x',
      read: () => {
        return "export default {\n  agents: [],\n  project: { key: 'A' /* the key */ },\n};\n";
      },
    });

    expect(commented.ok).toBe(false);
  });
});

describe('config-groups: what it refuses, with nothing written', () => {
  const refused = async (text: string, opts: { split?: boolean } = {}): Promise<string> => {
    const result = await ConfigCodemod.run({
      root: '/x',
      read: () => {
        return text;
      },
      ...opts,
    });

    return result.ok ? '' : result.reason;
  };

  test('a spread, a computed key, a typo and no object literal', async () => {
    await expect(refused('export default {\n  ...base,\n};\n')).resolves.toContain('spread');
    await expect(refused("export default {\n  ['a' + 'b']: 1,\n};\n")).resolves.toContain(
      'computed',
    );
    const typo = await refused('export default {\n  nme: 1,\n};\n');

    expect(typo).toContain(`${CONFIG} line 2: a key the config does not have`);
    expect(typo).not.toContain('nme');
    await expect(refused('export default make();\n')).resolves.toContain('not an object literal');
  });

  test('doctor with a layout key, and knowledge as a variable next to okf', async () => {
    await expect(
      refused('export default {\n  doctor: {\n    layout: {},\n  },\n};\n'),
    ).resolves.toContain('check.layout');
    await expect(refused('export default {\n  knowledge,\n  okf: {},\n};\n')).resolves.toContain(
      'write `knowledge` as a literal',
    );
  });

  test('a statement besides imports and the export, when the groups become modules', async () => {
    const text = "const x = 1;\nexport default {\n  agents: ['claude'],\n};\n";

    await expect(refused(text, { split: true })).resolves.toContain('move it by hand');
    await expect(refused(text)).resolves.toBe('');
  });
});

describe('config-groups: the type names of this release', () => {
  test('a flat file kept in one file takes VulcanConfigType, and so do the modules it keeps', async () => {
    const before = files({
      [CONFIG]:
        "import type { VulcanConfig } from '@venizia/vulcan';\nimport { rules } from './vulcan/rules.mts';\n\nexport default {\n  rules,\n} satisfies VulcanConfig;\n",
      '.configs/vulcan/rules.mts':
        "import type { TFlatConfig } from '@venizia/vulcan';\n\nexport const rules: TFlatConfig['rules'] = {};\n",
    });
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));

    expect(textOf({ changes, path: CONFIG })).toContain('} satisfies VulcanConfigType;');
    expect(textOf({ changes, path: CONFIG })).not.toContain('{ VulcanConfig }');
    expect(textOf({ changes, path: '.configs/vulcan/rules.mts' })).toContain(
      "TVulcanConfigInput['rules']",
    );
  });

  test('a module that already imports the new names is folded like an old one', async () => {
    const before = files({
      [CONFIG]:
        "import type { VulcanConfigType } from '@venizia/vulcan';\nimport { claude } from './vulcan/claude.mts';\n\nexport default {\n  claude,\n} satisfies VulcanConfigType;\n",
      '.configs/vulcan/claude.mts':
        "import type { VulcanConfig, VulcanConfigType } from '@venizia/vulcan';\n\nexport const claude = {} satisfies NonNullable<VulcanConfig.AgentType['claude']>;\n",
    });
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );

    expect(textOf({ changes, path: '.configs/vulcan/agent.mts' })).toContain('claude: {},');
    expect(textOf({ changes, path: '.configs/vulcan/agent.mts' })).toContain(
      'VulcanConfig.AgentType',
    );
    expect(changes).toContainEqual({ path: '.configs/vulcan/claude.mts' });
  });
});

/** The split the 0.5.0-7 and -8 scaffolds wrote: modules for claude, doctor, okf and packages. */
const SPLIT = {
  [CONFIG]: `import type { VulcanConfig } from '@venizia/vulcan';
import { claude, doctor, okf, packages } from './vulcan/index.mts';

export default {
  project: { key: 'DEMO' },
  agents: ['claude'],
  rules: { 'V-W02-001': 'on-user-word' },
  packages,
  okf,
  claude,
  doctor,
} satisfies VulcanConfig;
`,
  '.configs/vulcan/index.mts':
    "export { claude } from './claude.mts';\nexport { doctor } from './doctor.mts';\nexport { okf } from './okf.mts';\nexport { packages } from './packages.mts';\n",
  '.configs/vulcan/claude.mts':
    "import type { VulcanConfig } from '@venizia/vulcan';\n\n// What Claude may run.\nexport const claude = {\n  settings: { env: {} },\n} satisfies NonNullable<VulcanConfig['claude']>;\n",
  '.configs/vulcan/doctor.mts':
    "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const doctor = {} satisfies NonNullable<VulcanConfig['doctor']>;\n",
  '.configs/vulcan/okf.mts':
    "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const okf = { brand: 'Demo' } satisfies NonNullable<VulcanConfig['okf']>;\n",
  '.configs/vulcan/packages.mts':
    "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const packages: VulcanConfig['packages'] = undefined;\n",
  'package.json': '{ "name": "demo", "workspaces": [] }',
};

describe('config-groups: a split of the 0.5.0 scaffold', () => {
  test('into groups in one file: the modules keep their files and their types become the groups', async () => {
    const before = files(SPLIT);
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));
    const main = textOf({ changes, path: CONFIG });

    expect(main).toContain("import { claude, doctor, okf, packages } from './vulcan/index.mts';");
    expect(main).toContain("list: ['claude'],");
    expect(main).toContain('    packages,');
    expect(main).toContain('    claude,');
    expect(main).toContain('    doctor,');
    expect(textOf({ changes, path: '.configs/vulcan/claude.mts' })).toContain(
      "VulcanConfig.AgentType['claude']",
    );
    expect(textOf({ changes, path: '.configs/vulcan/doctor.mts' })).toContain(
      "VulcanConfig.CheckType['doctor']",
    );
    expect(textOf({ changes, path: '.configs/vulcan/okf.mts' })).toContain(
      "VulcanConfig.KnowledgeType['okf']",
    );
    expect(textOf({ changes, path: '.configs/vulcan/packages.mts' })).toContain(
      "VulcanConfig.ProjectType['packages']",
    );

    const after = files(SPLIT);
    const flat = await loaded(after.root);

    apply({ root: after.root, changes });

    const result = await loaded(after.root);
    expect(result).toBe(flat);
  });

  test('into one module per group: every value and comment carried, the old modules gone, the same config', async () => {
    const before = files(SPLIT);
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );
    const paths = changes
      .map((change) => {
        return change.path;
      })
      .sort();

    expect(paths).toEqual(
      [
        CONFIG,
        '.configs/vulcan/agent.mts',
        '.configs/vulcan/claude.mts',
        '.configs/vulcan/doctor.mts',
        '.configs/vulcan/check.mts',
        '.configs/vulcan/index.mts',
        '.configs/vulcan/okf.mts',
        '.configs/vulcan/knowledge.mts',
        '.configs/vulcan/packages.mts',
        '.configs/vulcan/project.mts',
      ].sort(),
    );
    expect(
      changes
        .filter((change) => {
          return change.text === undefined;
        })
        .map((change) => {
          return change.path;
        })
        .sort(),
    ).toEqual([
      '.configs/vulcan/claude.mts',
      '.configs/vulcan/doctor.mts',
      '.configs/vulcan/okf.mts',
      '.configs/vulcan/packages.mts',
    ]);
    expect(textOf({ changes, path: CONFIG })).toContain(
      'export default { project, agent, knowledge, check } satisfies VulcanConfigType;',
    );
    expect(textOf({ changes, path: '.configs/vulcan/agent.mts' })).toContain(
      "export const agent = {\n  list: ['claude'],\n  rules: { 'V-W02-001': 'on-user-word' },\n  // What Claude may run.\n  claude: {\n    settings: { env: {} },\n  },\n} satisfies VulcanConfig.AgentType;",
    );
    expect(textOf({ changes, path: '.configs/vulcan/knowledge.mts' })).toContain(
      "okf: { brand: 'Demo' }",
    );
    expect(textOf({ changes, path: '.configs/vulcan/project.mts' })).toContain(
      'packages: undefined,',
    );
    expect(textOf({ changes, path: '.configs/vulcan/index.mts' })).toBe(
      "export { project } from './project.mts';\nexport { agent } from './agent.mts';\nexport { knowledge } from './knowledge.mts';\nexport { check } from './check.mts';\n",
    );

    const after = files(SPLIT);
    const flat = await loaded(after.root);

    apply({ root: after.root, changes });

    expect(existsSync(join(after.root, '.configs/vulcan/claude.mts'))).toBe(false);
    const result = await loaded(after.root);
    expect(result).toBe(flat);
  });

  test('a flat single file into modules: the same config, comments kept', async () => {
    const before = files({ [CONFIG]: FLAT, 'package.json': '{}' });
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );

    expect(textOf({ changes, path: '.configs/vulcan/project.mts' })).toContain(
      "export const project = {\n  name: 'demo',\n  // The tools.\n  key: 'DEMO',",
    );
    expect(textOf({ changes, path: '.configs/vulcan/guard.mts' })).toBe(
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const guard = {\n  outside: 'deny',\n} satisfies NonNullable<VulcanConfig.GuardType>;\n",
    );
    expect(textOf({ changes, path: CONFIG })).toContain(
      "import type { VulcanConfigType } from '@venizia/vulcan';",
    );
    apply({ root: before.root, changes });

    const flat = files({ [CONFIG]: FLAT, 'package.json': '{}' });

    const result = await loaded(before.root);
    const expected = await loaded(flat.root);

    expect(result).toBe(expected);
  });

  test('an import the values use is carried into the module one folder deeper', async () => {
    const text = [
      "import { bundle } from './paths.mts';",
      "import type { VulcanConfig } from '@venizia/vulcan';",
      '',
      'export default {',
      '  knowledge: {',
      '    bundle: bundle,',
      '  },',
      "  agents: ['claude'],",
      '} satisfies VulcanConfig;',
      '',
    ].join('\n');
    const { changes } = await ok(
      ConfigCodemod.run({
        root: '/x',
        read: (path) => {
          return path === CONFIG ? text : undefined;
        },
        split: true,
      }),
    );

    expect(textOf({ changes, path: '.configs/vulcan/knowledge.mts' })).toContain(
      "import { bundle } from '../paths.mts';",
    );
    expect(textOf({ changes, path: '.configs/vulcan/agent.mts' })).not.toContain('paths.mts');
  });
});

describe('vulcan config codemod', () => {
  const run = (root: string, args: string[]) => {
    return runCli({ args: ['config', 'codemod', ...args], cwd: root });
  };

  test('--list names the codemod; an unknown name or option is a usage error', () => {
    const root = createProject({ files: {} });

    expect(run(root, ['--list']).stdout).toBe(
      'config-groups\ntype-names\nconfig-types\nevents-use\nevents-store\nquantities\nrules-tree\nrule-ids\n',
    );
    expect(run(root, ['nope']).code).toBe(2);
    expect(run(root, ['type-names', '--split']).code).toBe(2);
    expect(run(root, ['type-names', '--split']).stderr).toContain('--split does not apply');
    expect(run(root, ['config-groups', '--bad']).code).toBe(2);
  });

  test('--reverse changes nothing and says it is not reversible with exit 2, as a codemod tells migrate apply', () => {
    const root = createProject({ files: { [CONFIG]: FLAT } });

    for (const name of ['config-groups', 'type-names']) {
      const result = run(root, [name, '.', '--write', '--reverse']);

      expect(result.code, name).toBe(2);
      expect(result.stdout, name).toBe('not reversible: restore the config from git\n');
    }

    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(FLAT);
  });

  test('without --write it lists and writes nothing; with --write it writes; a second run has nothing to do', () => {
    const root = createProject({ files: { [CONFIG]: FLAT, 'package.json': '{}' } });
    const dry = run(root, ['config-groups', '.']);

    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('would write  .configs/vulcan.config.mts');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(FLAT);

    const written = run(root, ['config-groups', '.', '--write']);

    expect(written.code).toBe(0);
    expect(written.stdout).toContain('write  .configs/vulcan.config.mts');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toContain('agent: {');
    expect(run(root, ['config-groups', '.', '--write']).stdout).toContain('in groups already');
  });

  test('a config it cannot move is refused, exit 2, nothing written', () => {
    const text = 'export default {\n  ...base,\n};\n';
    const root = createProject({ files: { [CONFIG]: text } });
    const result = run(root, ['config-groups', '.', '--write']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('nothing was written');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(text);
  });

  test('the folder is the argument, and --split --write makes the modules', () => {
    const root = createProject({
      files: { 'app/.configs/vulcan.config.mts': FLAT, 'app/package.json': '{}' },
    });
    const result = run(root, ['config-groups', 'app', '--split', '--write']);

    expect(result.code).toBe(0);
    expect(existsSync(join(root, 'app/.configs/vulcan/agent.mts'))).toBe(true);
    expect(readFileSync(join(root, 'app/.configs/vulcan.config.mts'), 'utf8')).toContain(
      "from './vulcan/index.mts'",
    );
  });
});

/** The number of comment lines (`//` and block comments) in the given texts: what a codemod must not lose. */
const commentsIn = (texts: (string | undefined)[]): number => {
  return texts.reduce((sum, text) => {
    return sum + (text?.match(/(^|\s)\/\/|\/\*/g)?.length ?? 0);
  }, 0);
};

describe('config-groups --split: nothing a user wrote is lost or deleted', () => {
  const FIXTURE = {
    ...SPLIT,
    [CONFIG]: `// The header.
import type { VulcanConfig } from '@venizia/vulcan';
import { claude, doctor, okf, packages } from './vulcan/index.mts';

// Why the config is split.
export default {
  project: { key: 'DEMO' },
  agents: ['claude'],
  // The guard's own comment,
  // over two lines.
  guard: {
    outside: 'deny',
  },
  packages,
  okf,
  claude,
  doctor,
} satisfies VulcanConfig;
`,
  };

  test("every comment is kept: the header, the one above export default, the guard's and the one above a folded const", async () => {
    const before = files(FIXTURE);
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );
    const out = changes
      .filter((change) => {
        return change.text !== undefined;
      })
      .map((change) => {
        return change.text;
      });
    const text = out.join('\n');
    const inCount = commentsIn(Object.values(FIXTURE));

    expect(text).toContain('// The header.');
    expect(text).toContain('// Why the config is split.');
    expect(text).toContain("// The guard's own comment,\n// over two lines.\nexport const guard =");
    expect(text).toContain('// What Claude may run.');
    expect(commentsIn(out)).toBe(inCount);
  });

  test('a single file keeps every comment too', async () => {
    const before = files(FIXTURE);
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));
    const after = changes.map((change) => {
      return change.text;
    });

    // Only the main file and the type of each module change: the modules' comments stay in their files.
    expect(commentsIn(after)).toBe(commentsIn([FIXTURE[CONFIG], ...Object.values(SPLIT).slice(1)]));
  });

  test('no group starts with a blank line after its brace', async () => {
    const before = files({
      [CONFIG]: 'export default {\n  agents: [],\n\n  // A.\n  rules: {},\n\n  theme: {},\n};\n',
    });
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));

    expect(textOf({ changes, path: CONFIG })).not.toMatch(/\{\n\n/);
  });

  const refused = async (
    extra: Record<string, string>,
  ): Promise<{ reason: string; read: ReturnType<typeof files>['read'] }> => {
    const before = files({ ...FIXTURE, ...extra });
    const result = await ConfigCodemod.run({ root: before.root, read: before.read, split: true });

    return { reason: result.ok ? '' : result.reason, read: before.read };
  };

  test('a file outside .configs/vulcan/ is never folded or deleted', async () => {
    const { reason } = await refused({
      '.configs/vulcan/index.mts':
        "export { claude } from '../../../shared/claude.mts';\nexport { doctor } from './doctor.mts';\nexport { okf } from './okf.mts';\nexport { packages } from './packages.mts';\n",
    });

    expect(reason).toContain('is not under .configs/vulcan/');
  });

  test('a module with an extra export, a local name or a statement is refused with its line', async () => {
    const extra = await refused({
      '.configs/vulcan/claude.mts':
        "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const ALLOW = ['a'];\nexport const claude = {} satisfies NonNullable<VulcanConfig['claude']>;\n",
    });
    const local = await refused({
      '.configs/vulcan/claude.mts':
        "import type { VulcanConfig } from '@venizia/vulcan';\n\nconst base = { a: 1 };\nexport const claude = { ...base } satisfies NonNullable<VulcanConfig['claude']>;\n",
    });
    const reexports = await refused({
      '.configs/vulcan/index.mts':
        "export { claude } from './claude.mts';\nexport { doctor } from './doctor.mts';\nexport { okf } from './okf.mts';\nexport { packages } from './packages.mts';\nexport const extra = 1;\n",
    });

    expect(extra.reason).toContain(
      '.configs/vulcan/claude.mts line 3: the module holds more than the type import',
    );
    expect(extra.reason).not.toContain('ALLOW');
    expect(local.reason).toContain('.configs/vulcan/claude.mts line 3: the module holds more');
    expect(local.reason).not.toContain('base');
    expect(reexports.reason).toContain(
      '.configs/vulcan/index.mts line 5: a statement besides re-exports',
    );
    expect(reexports.reason).not.toContain('extra');
  });

  test('an index that exports a name the run does not fold is refused', async () => {
    const { reason } = await refused({
      '.configs/vulcan/index.mts':
        "export { claude } from './claude.mts';\nexport { doctor } from './doctor.mts';\nexport { okf } from './okf.mts';\nexport { packages } from './packages.mts';\nexport { mine } from './mine.mts';\n",
    });

    expect(reason).toContain('.configs/vulcan/index.mts line 5: an export this run does not fold');
    expect(reason).not.toContain('mine');
  });

  test('a module file of a group that is already there and is not folded is never overwritten', async () => {
    const { reason } = await refused({
      '.configs/vulcan/agent.mts': 'export const agent = { mine: 1 };\n',
    });

    expect(reason).toContain(
      '.configs/vulcan/agent.mts exists and is not one of the modules this run folds',
    );
  });
});

describe('config-groups --split: an index that uses export *', () => {
  const STAR = {
    ...SPLIT,
    '.configs/vulcan/index.mts':
      "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './okf.mts';\nexport * from './packages.mts';\n",
    '.configs/vulcan/packages.mts':
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const packages = [\n  { dir: 'a', name: 'a', path: 'packages/a' },\n] satisfies VulcanConfig['packages'];\n",
  };

  const run = (extra: Record<string, string>): Promise<TCodemodResult> => {
    const before = files({ ...STAR, ...extra });

    return ConfigCodemod.run({ root: before.root, read: before.read, split: true });
  };

  const refused = async (extra: Record<string, string>): Promise<string> => {
    const result = await run(extra);

    return result.ok ? '' : result.reason;
  };

  test('the modules are followed and folded, and the config loads the same', async () => {
    const before = files(STAR);
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );

    expect(textOf({ changes, path: '.configs/vulcan/project.mts' })).toContain(
      "packages: [\n    { dir: 'a', name: 'a', path: 'packages/a' },\n  ],",
    );
    expect(
      changes
        .filter((change) => {
          return change.text === undefined;
        })
        .map((change) => {
          return change.path;
        })
        .sort(),
    ).toEqual([
      '.configs/vulcan/claude.mts',
      '.configs/vulcan/doctor.mts',
      '.configs/vulcan/okf.mts',
      '.configs/vulcan/packages.mts',
    ]);

    const flat = await loaded(files(STAR).root);

    apply({ root: before.root, changes });

    const result = await loaded(before.root);
    expect(result).toBe(flat);
  });

  test('a barrel behind a barrel is followed and deleted with its modules', async () => {
    const { changes } = await ok(
      run({
        '.configs/vulcan/index.mts':
          "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './lists/index.mts';\n",
        '.configs/vulcan/lists/index.mts':
          "export * from '../okf.mts';\nexport * from '../packages.mts';\n",
      }),
    );

    expect(changes).toContainEqual({ path: '.configs/vulcan/lists/index.mts' });
    expect(changes).toContainEqual({ path: '.configs/vulcan/packages.mts' });
  });

  test('a star to a module this run does not fold is refused: its exports would be lost', async () => {
    const extra = { '.configs/vulcan/mine.mts': 'export const mine = 1;\n' };
    const inIndex = await refused({
      ...extra,
      '.configs/vulcan/index.mts': `${STAR['.configs/vulcan/index.mts']}export * from './mine.mts';\n`,
    });
    const nested = await refused({
      ...extra,
      '.configs/vulcan/index.mts':
        "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './lists.mts';\n",
      '.configs/vulcan/lists.mts':
        "export * from './okf.mts';\nexport * from './packages.mts';\nexport * from './mine.mts';\n",
    });

    expect(inIndex).toContain(
      '.configs/vulcan/index.mts line 5: a re-export of a file this run does not fold',
    );
    expect(nested).toContain(
      '.configs/vulcan/lists.mts line 3: a re-export of a file this run does not fold',
    );
    expect(`${inIndex}${nested}`).not.toContain('mine');
  });

  test('a star out of .configs/vulcan/, a name two stars export and a namespace star are refused', async () => {
    const index = STAR['.configs/vulcan/index.mts'];
    const outside = await refused({
      '.configs/vulcan/index.mts': `export * from '../shared.mts';\n${index}`,
      '.configs/shared.mts': 'export const other = 1;\n',
    });
    const twice = await refused({
      '.configs/vulcan/index.mts': `${index}export * from './again.mts';\n`,
      '.configs/vulcan/again.mts': 'export const packages = [];\n',
    });
    const namespace = await refused({
      '.configs/vulcan/index.mts': `${index}export * as all from './packages.mts';\n`,
    });

    expect(outside).toContain(
      '.configs/vulcan/index.mts line 1: it names a file that is not under .configs/vulcan/',
    );
    expect(outside).not.toContain('shared');
    expect(twice).toContain('more than one');
    expect(namespace).toContain('.configs/vulcan/index.mts line 5: a statement besides re-exports');
    expect(namespace).not.toContain('packages.mts');
  });

  test('two indexes that reach the same module are one binding', async () => {
    const { changes } = await ok(
      run({
        '.configs/vulcan/index.mts':
          "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './left.mts';\nexport * from './right.mts';\n",
        '.configs/vulcan/left.mts': "export * from './okf.mts';\nexport * from './packages.mts';\n",
        '.configs/vulcan/right.mts': "export * from './packages.mts';\n",
      }),
    );

    for (const name of ['left', 'right', 'packages']) {
      expect(changes).toContainEqual({ path: `.configs/vulcan/${name}.mts` });
    }
  });

  test('the notes call an index that is written again written, not deleted', async () => {
    const { notes } = await ok(run({}));

    expect(
      notes.filter((note) => {
        return note.startsWith('.configs/vulcan/index.mts');
      }),
    ).toEqual([]);
  });

  test('into one file: every module the config reaches is retyped, through any index', async () => {
    const before = files({
      ...STAR,
      '.configs/vulcan/index.mts':
        "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './lists/index.mts';\nexport * from './okf.mts';\n",
      '.configs/vulcan/lists/index.mts': "export * from './apps.mts';\n",
      '.configs/vulcan/lists/apps.mts': STAR['.configs/vulcan/packages.mts'],
      '.configs/vulcan/unused.mts': "export const x: VulcanConfig['okf'] = {};\n",
    });
    const { changes } = await ok(ConfigCodemod.run({ root: before.root, read: before.read }));

    expect(textOf({ changes, path: '.configs/vulcan/lists/apps.mts' })).toContain(
      "VulcanConfig.ProjectType['packages']",
    );
    expect(textOf({ changes, path: '.configs/vulcan/claude.mts' })).toContain(
      "VulcanConfig.AgentType['claude']",
    );
    expect(
      changes.map((change) => {
        return change.path;
      }),
    ).not.toContain('.configs/vulcan/unused.mts');
  });

  test('a module with a local const stays refused', async () => {
    const reason = await refused({
      '.configs/vulcan/packages.mts':
        "const one = { name: 'a', path: 'packages/a' };\n\nexport const packages = [one];\n",
    });

    expect(reason).toContain(
      '.configs/vulcan/packages.mts line 1: the module holds more than the type import',
    );
    expect(reason).not.toContain('packages/a');
  });

  test('two barrels that export each other end in a refusal', async () => {
    const reason = await refused({
      '.configs/vulcan/index.mts': "export * from './loop.mts';\n",
      '.configs/vulcan/loop.mts': "export * from './index.mts';\n",
    });

    expect(reason).toContain(
      '.configs/vulcan/index.mts: no value the codemod can read is exported under the name',
    );
  });
});

/** The shape an app hit: names that differ from the keys, an `export *` index, and an array that ends in `satisfies`. */
describe('config-groups --split: an app config behind an export * index', () => {
  const APP = {
    [CONFIG]: `import type { VulcanConfig } from '@venizia/vulcan';
import { claudeSetting, doctorSetting, okfSetting, packages } from './vulcan/index.mts';

export default {
  name: 'demo',
  project: { key: 'DEMO' },
  agents: ['claude'],
  packages,
  okf: okfSetting,
  claude: claudeSetting,
  doctor: doctorSetting,
} satisfies VulcanConfig;
`,
    '.configs/vulcan/index.mts':
      "export * from './claude.mts';\nexport * from './doctor.mts';\nexport * from './okf.mts';\nexport * from './packages.mts';\n",
    '.configs/vulcan/claude.mts':
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const claudeSetting = {\n  settings: { env: {} },\n} satisfies VulcanConfig['claude'];\n",
    '.configs/vulcan/doctor.mts':
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const doctorSetting = {\n  privateValues: { acknowledged: [] },\n} satisfies VulcanConfig['doctor'];\n",
    '.configs/vulcan/okf.mts':
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const okfSetting = { brand: 'Demo' } satisfies VulcanConfig['okf'];\n",
    '.configs/vulcan/packages.mts':
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const packages = [\n  { dir: 'core', name: '@demo/core', path: 'packages/core' },\n  { dir: 'web', name: '@demo/web', path: 'packages/web' },\n] satisfies VulcanConfig['packages'];\n",
    'package.json': '{ "name": "demo", "workspaces": [] }',
  };

  test('every module is folded under its config key, and the config loads the same', async () => {
    const before = files(APP);
    const { changes } = await ok(
      ConfigCodemod.run({ root: before.root, read: before.read, split: true }),
    );

    expect(textOf({ changes, path: '.configs/vulcan/project.mts' })).toContain(
      "{ dir: 'web', name: '@demo/web', path: 'packages/web' },",
    );
    expect(textOf({ changes, path: '.configs/vulcan/agent.mts' })).toContain('claude: {');
    expect(textOf({ changes, path: '.configs/vulcan/check.mts' })).toContain('doctor: {');
    expect(textOf({ changes, path: '.configs/vulcan/knowledge.mts' })).toContain(
      "okf: { brand: 'Demo' }",
    );

    const flat = await loaded(files(APP).root);

    apply({ root: before.root, changes });

    const result = await loaded(before.root);
    expect(result).toBe(flat);
  });

  test('a module with a local const beside its value is refused with its line', async () => {
    const before = files({
      ...APP,
      '.configs/vulcan/doctor.mts':
        "import type { VulcanConfig } from '@venizia/vulcan';\n\nconst ADDRESS_FILES = ['a.md', 'b.md'];\n\nexport const doctorSetting = {\n  privateValues: {\n    acknowledged: [{ path: `{${ADDRESS_FILES.join(',')}}`, kinds: ['ipv4'], reason: 'docs' }],\n  },\n} satisfies VulcanConfig['doctor'];\n",
    });
    const result = await ConfigCodemod.run({ root: before.root, read: before.read, split: true });

    const reason = result.ok ? '' : result.reason;

    expect(reason).toContain('.configs/vulcan/doctor.mts line 3: the module holds more');
    expect(reason).not.toContain('ADDRESS_FILES');
  });
});

describe('vulcan config codemod --split --write: what it deletes', () => {
  const run = (root: string, args: string[]) => {
    return runCli({ args: ['config', 'codemod', ...args], cwd: root });
  };

  test('a file outside the project that an import names is left alone, exit 2, nothing written', () => {
    const parent = createProject({
      files: {
        'shared/claude.mts': 'export const claude = { settings: {} };\n',
        'app/package.json': '{}',
        'app/.configs/vulcan.config.mts':
          "import { claude } from './vulcan/index.mts';\n\nexport default {\n  agents: ['claude'],\n  claude,\n};\n",
        'app/.configs/vulcan/index.mts': "export { claude } from '../../../shared/claude.mts';\n",
      },
    });
    const result = run(join(parent, 'app'), ['config-groups', '.', '--split', '--write']);

    expect(result.code).toBe(2);
    expect(existsSync(join(parent, 'shared/claude.mts'))).toBe(true);
    expect(existsSync(join(parent, 'app/.configs/vulcan/agent.mts'))).toBe(false);
  });

  test('a module that is a link to a file outside .configs/vulcan/ is not read, so nothing is folded or deleted', () => {
    const root = createProject({
      files: { ...SPLIT, 'shared.mts': 'export const claude = { settings: {} };\n' },
    });

    rmSync(join(root, '.configs/vulcan/claude.mts'));
    symlinkSync(join(root, 'shared.mts'), join(root, '.configs/vulcan/claude.mts'));

    const result = run(root, ['config-groups', '.', '--split', '--write']);

    expect(result.code).toBe(2);
    expect(existsSync(join(root, 'shared.mts'))).toBe(true);
    expect(existsSync(join(root, '.configs/vulcan/agent.mts'))).toBe(false);
  });
});

describe('config-groups --split: the vulcan:apps block', () => {
  test('a block with no project group to sit in is refused, nothing written', async () => {
    const text = `import type { VulcanConfig } from '@venizia/vulcan';

// vulcan:apps:start - written by vulcan project init and add; edit outside this block
// prettier-ignore
const apps = { "layout": {} };
// vulcan:apps:end

export default {
  agents: ['claude'],
  atlas: { sources: apps.sources },
} satisfies VulcanConfig;
`;
    const result = await ConfigCodemod.run({
      root: '/x',
      read: (path) => {
        return path === CONFIG ? text : undefined;
      },
      split: true,
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.reason).toContain('no `project` group');
  });
});

describe('config-groups --split: the markers stay with the block', () => {
  const BLOCK = `// vulcan:apps:start - written by vulcan project init and add; edit outside this block
// prettier-ignore
const apps = { "layout": {}, "packages": [], "presets": [], "sources": [] };
// vulcan:apps:end`;
  const DEFAULT = `export default {
  name: 'p',
  layout: apps.layout,
  packages: apps.packages,
  presets: apps.presets,
  atlas: { sources: apps.sources, paths: ['apps/*'] },
} satisfies VulcanConfig;
`;
  const TYPE = "import type { VulcanConfig } from '@venizia/vulcan';\n";

  const split = async (text: string) => {
    const planned = await ok(
      ConfigCodemod.run({
        root: '/x',
        read: (path) => {
          return path === CONFIG ? text : undefined;
        },
        split: true,
      }),
    );

    return planned.changes;
  };

  test('the usual init --preset config: no marker text is left above export default', async () => {
    const changes = await split(`${TYPE}\n${BLOCK}\n\n${DEFAULT}`);
    const config = textOf({ changes, path: CONFIG });

    expect(config).not.toContain('vulcan:apps');
    expect(config).not.toContain('prettier-ignore');
    expect(textOf({ changes, path: '.configs/vulcan/project.mts' })).toContain(
      '// vulcan:apps:end',
    );
  });

  test('the block as the first statement: its markers and prettier-ignore do not land in the config', async () => {
    const changes = await split(`// The header.\n${BLOCK}\n\n${TYPE}\n${DEFAULT}`);
    const config = textOf({ changes, path: CONFIG });

    expect(config).not.toContain('vulcan:apps');
    expect(config).not.toContain('prettier-ignore');
    expect(config).toContain('// The header.');
  });

  test('a comment above the type import after the block would be lost: refused, by its line', async () => {
    const text = `// The header.\n${BLOCK}\n\n// Above the default.\n${TYPE}\n${DEFAULT}`;
    const result = await ConfigCodemod.run({
      root: '/x',
      read: (path) => {
        return path === CONFIG ? text : undefined;
      },
      split: true,
    });
    const reason = result.ok ? '' : result.reason;

    expect(reason).toContain(`a comment would be lost (${CONFIG} line 7)`);
    expect(reason).not.toContain('Above the default');
  });

  test('a comment above export default that is not the marker is kept', async () => {
    const changes = await split(`${TYPE}\n${BLOCK}\n\n// Mine.\n${DEFAULT}`);
    const config = textOf({ changes, path: CONFIG });

    expect(config).toContain('// Mine.');
    expect(config).not.toContain('vulcan:apps');
  });

  test('a group imports apps only when it reads the identifier, not the word in a string', async () => {
    const changes = await split(
      `${TYPE}\n${BLOCK}\n\nexport default {\n  name: 'p',\n  layout: apps.layout,\n  atlas: { paths: ['apps/*'] },\n} satisfies VulcanConfig;\n`,
    );

    expect(textOf({ changes, path: '.configs/vulcan/knowledge.mts' })).not.toContain(
      './project.mts',
    );
  });
});

describe('config-groups on a config that is in groups already', () => {
  const configOf = (opts: { text: string }) => {
    return files({ [CONFIG]: opts.text, 'package.json': '{}' });
  };

  const runGroups = (opts: { root: string; args: string[] }) => {
    return runCli({
      args: ['config', 'codemod', 'config-groups', '.', ...opts.args],
      cwd: opts.root,
    });
  };

  /** Grouped, with the first key on the line of `{`: the layout `config-groups` cannot cut, and need not. */
  const GROUPED = `export default { project: { key: 'DEMO' },
  agent: { list: ['claude'] },
  common: { local: { autoClean: false } },
};
`;

  /** One group and one key of the flat shape. */
  const HALF = `export default {
  agent: { list: ['claude'] },
  name: 'Demo',
};
`;

  const HALF_ON_BRACE_LINE = `export default { agent: { list: ['claude'] },
  name: 'Demo',
};
`;

  /** Grouped top-level keys, but `board` holds old page keys: the loader calls this flat. */
  const OLD_BOARD = `export default {
  project: { key: 'DEMO' },
  board: { owner: 'Ana', title: 'Demo' },
};
`;

  test('a grouped config is nothing to change, whatever its layout', async () => {
    const { root, read } = configOf({ text: GROUPED });

    await expect(ConfigCodemod.run({ root, read })).resolves.toEqual({
      ok: true,
      changes: [],
      notes: ['the config is in groups already: nothing to do'],
    });
  });

  test('the dry run and --write exit 0, say so and leave the file as it was', () => {
    const { root } = configOf({ text: GROUPED });

    for (const args of [[], ['--write']]) {
      const result = runGroups({ root, args });

      expect(result.code, args.join(' ')).toBe(0);
      expect(result.stdout, args.join(' ')).toContain('in groups already');
    }

    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(GROUPED);
  });

  test('a board holding old page keys is flat, not a grouped no-op', async () => {
    const { root, read } = configOf({ text: OLD_BOARD });
    const result = await ok(ConfigCodemod.run({ root, read }));

    expect(result.changes).toHaveLength(1);
    expect(textOf({ changes: result.changes, path: CONFIG })).toContain('page: { owner:');
  });

  test('a grouped board with a spread is still read as grouped', async () => {
    const text = `export default {
  project: { key: 'DEMO' },
  board: { page: { owner: 'Ana' }, ...x },
};
`;
    const { root, read } = configOf({ text });
    const result = await ConfigCodemod.run({ root, read });

    expect(result.ok).toBe(true);
    expect(result.ok ? result.changes : []).toEqual([]);
  });

  test('a half-grouped config is still refused, exit 2, nothing written', async () => {
    const cases: { text: string; reason: string }[] = [
      { text: HALF, reason: 'a key the config does not have' },
      { text: HALF_ON_BRACE_LINE, reason: 'the first key is on the line of `{`' },
    ];

    for (const { text, reason } of cases) {
      const { root, read } = configOf({ text });
      const result = await ConfigCodemod.run({ root, read });

      expect(result.ok, text).toBe(false);
      expect(result.ok ? '' : result.reason, text).toContain(reason);

      const cli = runGroups({ root, args: ['--write'] });

      expect(cli.code, text).toBe(2);
      expect(cli.stderr, text).toContain('nothing was written');
      expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(text);
    }
  });
});
