import { afterAll, describe, expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolRunner } from '../../commands/x.command.ts';
import { VulcanConfigSchema } from '../../config/index.ts';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { ManifestConstants, ProjectManifest } from '../../manifest/index.ts';
import { Bunfig } from '../../create/bunfig.ts';
import { checkFiles } from '../helpers/format.helper.ts';
import { groupsOf } from '../helpers/groups.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG = {
  packages: [
    { dir: 'kernel', name: '@x/kernel', aliases: ['k'] },
    { dir: 'old', name: '@x/old', retired: true, path: 'backends/old' },
  ],
  knowledge: {
    bundle: '.agents/knowledge',
    changelogs: 'docs/changes',
  },
  atlas: { tagPattern: '<dir>-v<version>', ignoreTags: ['*/0.0.1-0'] },
};

const render = (opts: { root: string; config: object }): string => {
  return ProjectManifest.render({ root: opts.root, config: VulcanConfigSchema.parse(opts.config) });
};

describe('ProjectManifest.render', () => {
  test('the text is already formatted for bun fmt: short arrays on one line, so lint stays green', () => {
    const root = createProject({ files: { 'bunfig.toml': Bunfig.render() } });
    const text = render({ root, config: CONFIG });

    writeFileSync(join(root, 'vulcan.manifest.json'), text);

    const result = checkFiles({ root, glob: 'vulcan.manifest.json' });

    expect(result.code, result.output).toBe(0);
    expect(text).toContain('"aliases": ["k"]');
  });

  test('the contract shape, data only, schemaVersion 1', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });
    const manifest = JSON.parse(render({ root, config: CONFIG }));

    expect(Object.keys(manifest)).toEqual([
      '$generated',
      'schemaVersion',
      'name',
      'packages',
      'knowledge',
      'release',
      'rules',
      'theme',
    ]);
    expect(manifest.$generated).toBe(
      'by vulcan project sync from .configs/vulcan.config.* - do not edit',
    );
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.name).toBe('acme');
    expect(manifest.packages).toEqual([
      { name: '@x/kernel', dir: 'kernel', path: 'packages/kernel', aliases: ['k'], retired: false },
      { name: '@x/old', dir: 'old', path: 'backends/old', aliases: [], retired: true },
    ]);
    expect(manifest.knowledge).toEqual({
      bundle: '.agents/knowledge',
      changelogs: 'docs/changes',
    });
    expect(manifest.release).toEqual({
      tagPattern: '<dir>-v<version>',
      ignoreTags: ['*/0.0.1-0'],
    });
    expect(manifest.rules.project).toBe('.agents/rules.md');
  });

  test('knowledge.siteUrl is written into the manifest, and an address that is not http or https is refused', () => {
    const root = createProject({ files: {} });
    const manifest = JSON.parse(
      render({
        root,
        config: {
          ...CONFIG,
          knowledge: { ...CONFIG.knowledge, siteUrl: 'https://acme.example.test' },
        },
      }),
    );

    expect(manifest.knowledge.siteUrl).toBe('https://acme.example.test');
    expect(JSON.parse(render({ root, config: CONFIG })).knowledge.siteUrl).toBeUndefined();

    for (const siteUrl of [
      'acme.example.test',
      'ftp://acme.example.test',
      'https://u:p@acme.example.test',
    ]) {
      expect(() => {
        return render({ root, config: { ...CONFIG, knowledge: { ...CONFIG.knowledge, siteUrl } } });
      }).toThrow();
    }
  });

  test('legacy tag templates are written after the current one, and only when the config lists some', () => {
    const root = createProject({ files: {} });
    const withLegacy = JSON.parse(
      render({
        root,
        config: { atlas: { tagPattern: 'vulcan-v<version>', legacyTagPatterns: ['v<version>'] } },
      }),
    );
    const without = JSON.parse(
      render({ root, config: { atlas: { tagPattern: 'vulcan-v<version>' } } }),
    );

    expect(Object.keys(withLegacy.release)).toEqual([
      'tagPattern',
      'legacyTagPatterns',
      'ignoreTags',
    ]);
    expect(withLegacy.release.legacyTagPatterns).toEqual(['v<version>']);
    expect(Object.keys(without.release)).toEqual(['tagPattern', 'ignoreTags']);
  });

  test('every base rule is recorded with a hash of its text', () => {
    const root = createProject({ files: {} });
    const { base } = JSON.parse(render({ root, config: {} })).rules;

    expect(Object.keys(base)).toContain('V-W02-001');
    expect(
      Object.values(base).every((hash) => {
        return /^[0-9a-f]{8}$/.test(String(hash));
      }),
    ).toBe(true);
  });

  test("the config's name wins; without one or a package name, the directory's", () => {
    const root = createProject({ files: {} });

    expect(JSON.parse(render({ root, config: { name: 'demo' } })).name).toBe('demo');
    expect(JSON.parse(render({ root, config: {} })).name).toBe(
      root.split('/').pop()?.toLowerCase(),
    );
  });

  test("a consumer's sources ride in its manifest - atlas reads nothing else", () => {
    const root = createProject({ files: {} });
    const withSources = JSON.parse(
      render({
        root,
        config: { atlas: { sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis' }] } },
      }),
    );

    expect(withSources.sources).toEqual([
      { name: 'ignis', repo: 'VENIZIA-AI/ignis', ref: 'develop' },
    ]);
    expect(JSON.parse(render({ root, config: {} })).sources).toBeUndefined();
  });

  test('byte-stable: the same config renders the same text', () => {
    const root = createProject({ files: {} });

    expect(render({ root, config: CONFIG })).toBe(render({ root, config: CONFIG }));
  });
});

/** The public key `atlas index keygen` prints: the base64 of the 32 raw bytes of an ed25519 key. */
const newPublicKey = (): string => {
  const spki = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' });

  return spki.subarray(spki.length - 32).toString('base64');
};

describe('the prebuilt index in the manifest (C27)', () => {
  const root = createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });

  test('the keys ride in an atlas block after the rules, and the switch beside them', () => {
    const key = newPublicKey();
    const manifest = JSON.parse(
      render({
        root,
        config: { ...CONFIG, atlas: { ...CONFIG.atlas, index: { keys: [key] }, prebuilt: false } },
      }),
    );

    expect(Object.keys(manifest)).toEqual([
      '$generated',
      'schemaVersion',
      'name',
      'packages',
      'knowledge',
      'release',
      'rules',
      'atlas',
      'theme',
    ]);
    expect(manifest.atlas).toEqual({ index: { keys: [key] }, prebuilt: false });
    expect(manifest.schemaVersion).toBe(1);
  });

  test('sources come first, then the atlas block', () => {
    const manifest = JSON.parse(
      render({
        root,
        config: {
          atlas: {
            sources: [{ name: 'ignis', repo: 'VENIZIA-AI/ignis' }],
            index: { keys: [newPublicKey()] },
          },
        },
      }),
    );
    const keys = Object.keys(manifest);

    expect(keys.indexOf('sources')).toBeLessThan(keys.indexOf('atlas'));
  });

  test('the theme block carries the seeds the project gave and the resolved tokens, and the schema version stays 1', () => {
    const theme = { accent: '#0277bd', accentDark: '#38bdf8', accentText: '#01579b' };
    const manifest = JSON.parse(render({ root, config: { theme } }));

    expect(manifest.theme).toMatchObject({ ...theme, preset: 'venizia', radius: '4px' });
    expect(manifest.theme.tokens.light.accent).toBe('#0277bd');
    expect(manifest.theme.tokens.dark.accent).toBe('#38bdf8');
    expect(manifest.theme.tokens.light.ink).toBe('#000000');
    expect(manifest.schemaVersion).toBe(1);
  });

  test('a project with no theme gets the default preset, written as the resolved set with no seeds', () => {
    const manifest = JSON.parse(render({ root, config: CONFIG }));

    expect(manifest.theme).not.toHaveProperty('accent');
    expect(manifest.theme.preset).toBe('venizia');
    expect(manifest.theme.tokens.light).toMatchObject({
      accent: '#8a5a20',
      'accent-soft': '#f5ecdf',
    });
    expect(manifest.theme.tokens.dark).toMatchObject({ accent: '#dead6a', ground: '#1b1b1f' });
  });

  test('a config that sets neither renders the text it always did', () => {
    const plain = render({ root, config: CONFIG });

    expect(
      render({
        root,
        config: { ...CONFIG, atlas: { ...CONFIG.atlas, index: { keys: [] }, prebuilt: true } },
      }),
    ).toBe(plain);
    expect(JSON.parse(plain)).not.toHaveProperty('atlas');
  });

  test.each([
    ['text that is not base64 of 32 bytes', 'not-a-key'],
    ['a key of the wrong length', Buffer.alloc(31).toString('base64')],
    ['a key with a trailing space', `${newPublicKey()} `],
  ])('%s is refused when the config is read', (_label, key) => {
    const result = VulcanConfigSchema.safeParse({ atlas: { index: { keys: [key] } } });

    expect(result.success).toBe(false);
    expect(result.success ? '' : result.error.message).toContain('atlas index keygen');
  });

  test('a manifest rendered before the keys were listed differs from the one the config renders', () => {
    const before = render({ root, config: CONFIG });
    const after = render({
      root,
      config: { ...CONFIG, atlas: { ...CONFIG.atlas, index: { keys: [newPublicKey()] } } },
    });

    expect(before).not.toBe(after);
  });
});

describe('package kind in the manifest', () => {
  test('a lib carries its kind and path, an app without a kind carries none', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });
    const manifest = JSON.parse(
      render({
        root,
        config: {
          packages: [
            { dir: 'api', name: 'api', path: 'services/api' },
            {
              dir: 'merchant',
              name: '@nx/merchant',
              path: 'frontends/features/merchant',
              type: 'lib',
            },
          ],
        },
      }),
    );

    expect(manifest.packages[0]).not.toHaveProperty('kind');
    expect(manifest.packages[1]).toMatchObject({
      type: 'lib',
      path: 'frontends/features/merchant',
    });
  });
});

describe('layout and presets in the manifest', () => {
  test('rendered after the packages when the config has them, absent otherwise', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });
    const preset = { spec: 'ignis', side: 'backend', summary: 'An API.' };
    const manifest = JSON.parse(
      render({
        root,
        config: { ...CONFIG, layout: { backend: 'services', shared: 'libs' }, presets: [preset] },
      }),
    );

    expect(Object.keys(manifest).slice(3, 6)).toEqual(['packages', 'layout', 'presets']);
    expect(manifest.layout).toEqual({ backend: 'services', shared: 'libs' });
    expect(manifest.presets).toEqual([preset]);

    const bare = JSON.parse(render({ root, config: CONFIG }));

    expect('layout' in bare).toBe(false);
    expect('presets' in bare).toBe(false);
  });
});

describe('shared summaries in the manifest', () => {
  test('a recorded preset carries its shared summary, and one without it carries none', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });
    const withShared = {
      spec: 'ignis',
      side: 'backend',
      summary: 'An API.',
      lib: 'A lib.',
      shared: 'Side-neutral types.',
    };
    const without = { spec: 'ardor', side: 'frontend', summary: 'An admin.' };
    const manifest = JSON.parse(
      render({ root, config: { ...CONFIG, presets: [withShared, without] } }),
    );

    expect(manifest.presets[0]).toEqual(withShared);
    expect(manifest.presets[1]).toEqual(without);
    expect(manifest.presets[1]).not.toHaveProperty('shared');
  });
});

describe('the preset kind of a package in the manifest', () => {
  const root = (): string => {
    return createProject({ files: { 'package.json': '{ "name": "@x/acme-workspace" }' } });
  };

  test('a package made from the shared kind carries presetType after its kind', () => {
    const text = render({
      root: root(),
      config: {
        ...CONFIG,
        packages: [
          {
            dir: 'common',
            name: '@x/common',
            path: 'libs/common',
            type: 'lib',
            presetType: 'shared',
          },
        ],
      },
    });
    const [entry] = JSON.parse(text).packages;

    expect(entry).toEqual({
      name: '@x/common',
      dir: 'common',
      path: 'libs/common',
      aliases: [],
      retired: false,
      type: 'lib',
      presetType: 'shared',
    });
    expect(Object.keys(entry).slice(-2)).toEqual(['type', 'presetType']);
  });

  test('a package without it renders no presetType at all, so a project that never used it keeps its manifest', () => {
    const text = render({
      root: root(),
      config: {
        ...CONFIG,
        packages: [
          { dir: 'money', name: '@x/money', path: 'libs/money', type: 'lib' },
          { dir: 'kernel', name: '@x/kernel' },
        ],
      },
    });

    expect(text).not.toContain('presetType');
    expect(JSON.parse(text).packages[0]).toEqual({
      name: '@x/money',
      dir: 'money',
      path: 'libs/money',
      aliases: [],
      retired: false,
      type: 'lib',
    });
  });
});

describe('the manifest in sync, doctor and vulcan atlas', () => {
  const PROJECT = {
    '.configs/vulcan.config.mts': `export default ${JSON.stringify(groupsOf({ flat: CONFIG }))};\n`,
    'AGENTS.md': '# x\n',
  };

  test('sync writes it, and a second sync leaves it unchanged', () => {
    const root = createProject({ files: PROJECT });

    runCli({ args: ['project', 'sync'], cwd: root });

    expect(existsSync(join(root, ManifestConstants.FILE))).toBe(true);
    expect(runCli({ args: ['project', 'sync'], cwd: root }).stderr).toContain(
      `unchanged ${ManifestConstants.FILE}`,
    );
  });

  test('sync writes the listed keys into the manifest, and doctor accepts it', async () => {
    const key = newPublicKey();
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': `export default ${JSON.stringify(groupsOf({ flat: { ...CONFIG, atlas: { ...CONFIG.atlas, index: { keys: [key] } } } }))};\n`,
        'AGENTS.md': '# x\n',
      },
    });

    runCli({ args: ['project', 'sync'], cwd: root });

    expect(JSON.parse(readFileSync(join(root, ManifestConstants.FILE), 'utf8')).atlas).toEqual({
      index: { keys: [key] },
    });
    const result = await DoctorRunner.runChecks({ root });
    expect(
      result.map((violation) => {
        return violation.check;
      }),
    ).not.toContain(DoctorChecks.MANIFEST);
  });

  test('doctor fails a manifest the config moved past', async () => {
    const root = createProject({ files: PROJECT });

    runCli({ args: ['project', 'sync'], cwd: root });

    const fresh = await DoctorRunner.runChecks({ root });

    // Positive control: the same check, after the config changes under the committed manifest - in
    // a new process, as doctor runs: this one has the first config module cached.
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      "export default { project: { name: 'moved' } };\n",
    );

    const stale = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(
      fresh.map((violation) => {
        return violation.check;
      }),
    ).not.toContain(DoctorChecks.MANIFEST);
    expect(stale.code).toBe(1);
    expect(stale.stderr).toContain(`[${DoctorChecks.MANIFEST}]`);
    expect(stale.stderr).toContain('stale against the config');
  });

  test('a manifest without $generated is not current: doctor flags it as stale', async () => {
    const root = createProject({ files: PROJECT });

    runCli({ args: ['project', 'sync'], cwd: root });

    const path = join(root, ManifestConstants.FILE);
    const { $generated, ...old } = JSON.parse(readFileSync(path, 'utf8'));

    writeFileSync(path, `${JSON.stringify(old, null, 2)}\n`);

    expect($generated).toBeDefined();
    expect(JSON.parse(readFileSync(path, 'utf8')).$generated).toBeUndefined();
    const result = await DoctorRunner.runChecks({ root });
    expect(
      result.map((violation) => {
        return violation.check;
      }),
    ).toContain(DoctorChecks.MANIFEST);
  });

  test('a sync after a manifest lost its $generated key writes the key back', () => {
    const root = createProject({ files: PROJECT });

    runCli({ args: ['project', 'sync'], cwd: root });

    const path = join(root, ManifestConstants.FILE);
    const { $generated, ...old } = JSON.parse(readFileSync(path, 'utf8'));

    writeFileSync(path, `${JSON.stringify(old, null, 2)}\n`);
    runCli({ args: ['project', 'sync'], cwd: root });

    expect($generated).toBeDefined();
    expect(JSON.parse(readFileSync(path, 'utf8')).$generated).toBe($generated);
  });

  test('a hand-edited manifest fails C1 and the message says it is generated and how to fix it', () => {
    const root = createProject({ files: PROJECT });

    runCli({ args: ['project', 'sync'], cwd: root });

    const path = join(root, ManifestConstants.FILE);
    const edited = JSON.parse(readFileSync(path, 'utf8'));

    edited.name = 'edited-by-hand';
    writeFileSync(path, `${JSON.stringify(edited, null, 2)}\n`);

    const result = runCli({ args: ['project', 'doctor'], cwd: root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`[${DoctorChecks.MANIFEST}]`);
    expect(result.stderr).toContain('generated');
    expect(result.stderr).toContain("run 'bun node_modules/.bin/vulcan project sync'");
  });

  test('vulcan atlas hands the tool the manifest, rendered fresh', async () => {
    const root = createProject({ files: PROJECT });
    const environment = await ToolRunner.buildEnvironment({ root });

    expect(environment.ok).toBe(true);

    if (environment.ok) {
      expect(environment.env.VULCAN_MANIFEST).toBe(
        ProjectManifest.renderDescriptor({ root, config: VulcanConfigSchema.parse(CONFIG) }),
      );
      expect(readFileSync(join(root, '.configs/vulcan.config.mts'), 'utf8')).toContain('@x/kernel');
    }
  });
});
