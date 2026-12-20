import { OkfFrontmatter } from '@venizia/vulcan-okf';
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ProjectLayout } from '../../common/constants.ts';
import { AppsBlockProblems } from '../../create/common/index.ts';
import type { IAppsBlock, IPreset } from '../../create/index.ts';
import { AppsBlock, WorkspaceDocs } from '../../create/workspace-docs.ts';
import { PortRegistry, PresetRecord, WorkspaceManifest } from '../../create/workspace.ts';
import { ProjectScaffold } from '../../init/index.ts';
import { checkManifests } from '../helpers/format.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

const PRESET: IPreset = {
  presetVersion: 1,
  side: 'backend',
  summary: 'A fixture backend.',
  devPort: 3000,
  dependencies: { hono: '^4.13.13', '@venizia/widget-boot': '0.2.1' },
  devDependencies: { typescript: '^7.1.2' },
  peers: {},
  scripts: { dev: 'bun run src/index.ts' },
  checks: ['typecheck'],
  urls: [],
  imports: {},
  files: '/x',
  atlas: [],
};

const BLOCK: IAppsBlock = {
  layout: { backend: 'services', shared: 'libs' },
  packages: [{ dir: 'core-api', name: 'core-api', path: 'services/core-api' }],
  presets: [],
  sources: [{ name: 'widget', repo: 'example/widget', ref: 'develop' }],
};

/** The module of a new monorepo that holds the apps block: `.configs/vulcan/project.mts`. */
const projectModule = (opts: { project: string; key: string; block: IAppsBlock }): string => {
  return (
    WorkspaceDocs.renderSplitConfig(opts).find((file) => {
      return file.path === '.configs/vulcan/project.mts';
    })?.content ?? ''
  );
};

// A project with the format settings init writes: what the renderers format with.
const FORMAT_ROOT = createProject({
  files: {
    '.configs/formatters/fmt.toml': ProjectScaffold.renderTemplate({
      template: 'fmt.toml',
      name: 'demo',
    }),
  },
});

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('workspace planners', () => {
  test('root manifest: private, workspaces, catalog, vulcan pinned exactly', () => {
    const manifest = JSON.parse(
      WorkspaceManifest.renderRoot({
        project: 'my-product',
        workspaces: ['services/*', 'libs/*'],
        catalog: { hono: '^4' },
        vulcanVersion: '0.3.0',
        root: FORMAT_ROOT,
      }),
    );

    expect(manifest).toEqual({
      name: 'my-product',
      private: true,
      workspaces: { packages: ['services/*', 'libs/*'], catalog: { hono: '^4' } },
      scripts: {
        dev: "bun run --filter '*' server:dev",
        fmt: 'bun --config=.configs/formatters/fmt.toml fmt --no-script',
        prepare: ProjectLayout.PREPARE_SCRIPT,
      },
      devDependencies: { '@venizia/vulcan': '0.3.0' },
    });
  });

  test('WorkspaceManifest.mergeCatalog keeps an existing version', () => {
    expect(
      WorkspaceManifest.mergeCatalog({
        catalog: { '@venizia/widget': '0.2.2' },
        additions: { '@venizia/widget': '0.2.3', react: '^19' },
      }),
    ).toEqual({ '@venizia/widget': '0.2.2', react: '^19' });
  });

  test('WorkspaceManifest.checkPeers names both versions when the catalog is outside the range', () => {
    expect(
      WorkspaceManifest.checkPeers({
        catalog: { '@venizia/widget-kernel': '0.2.2' },
        peers: { '@venizia/widget-kernel': '^0.3.0' },
      }),
    ).toBe(
      'the monorepo pins @venizia/widget-kernel 0.2.2, but the preset needs ^0.3.0 - move the catalog first',
    );
    expect(
      WorkspaceManifest.checkPeers({
        catalog: { '@venizia/widget-kernel': '0.2.2' },
        peers: { '@venizia/widget-kernel': '^0.2.2' },
      }),
    ).toBeUndefined();
  });

  test('WorkspaceManifest.checkPeers reads a caret-pinned catalog entry and skips a peer the catalog lacks', () => {
    expect(
      WorkspaceManifest.checkPeers({
        catalog: { kit: '^1.4.0' },
        peers: { kit: '^1.0.0', other: '^9.0.0' },
      }),
    ).toBeUndefined();
  });

  test('WorkspaceManifest.checkPeers refuses a prerelease pin that sorts before the release the peer range needs', () => {
    const message = WorkspaceManifest.checkPeers({
      catalog: { '@venizia/widget-kernel': '^0.2.2-5' },
      peers: { '@venizia/widget-kernel': '^0.2.2' },
    });

    expect(message).toContain('@venizia/widget-kernel ^0.2.2-5');
    expect(message).toContain('^0.2.2');
    expect(message).toContain('prerelease');
  });

  test('WorkspaceManifest.checkPeers accepts a prerelease pin when the peer range itself names that prerelease line', () => {
    expect(
      WorkspaceManifest.checkPeers({ catalog: { kit: '0.2.2-5' }, peers: { kit: '^0.2.2-0' } }),
    ).toBeUndefined();
  });

  test('WorkspaceManifest.checkPeers answers a catalog value that is not a version with a message, never a crash', () => {
    for (const pinned of ['workspace:*', 'git+https://example.test/kit.git', '>=1.0.0', 'latest']) {
      const message = WorkspaceManifest.checkPeers({
        catalog: { kit: pinned },
        peers: { kit: '^1.0.0' },
      });

      expect(message).toContain(`kit ${pinned}`);
      expect(message).toContain('^1.0.0');
      expect(message).toContain('not a version');
    }
  });

  describe('WorkspaceManifest.checkPeers with the versions the preset lists itself', () => {
    const own = {
      dependencies: { kit: '0.4.6-0' },
      devDependencies: { tool: '0.4.7-1' },
    };

    test('a pin equal to the preset own version in dependencies passes, prerelease or not', () => {
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { kit: '0.4.6-0' },
          peers: { kit: '^0.4.0' },
          presetVersions: own,
        }),
      ).toBeUndefined();
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { kit: '0.4.6' },
          peers: { kit: '^0.4.0' },
          presetVersions: { dependencies: { kit: '0.4.6' }, devDependencies: {} },
        }),
      ).toBeUndefined();
    });

    test('a pin equal to the preset own version in devDependencies passes', () => {
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { tool: '0.4.7-1' },
          peers: { tool: '^0.4.0' },
          presetVersions: own,
        }),
      ).toBeUndefined();
    });

    test('a pin that differs from the preset own version is checked as today', () => {
      const peers = { kit: '^0.4.0' };

      // A prerelease that is not the preset's own.
      expect(
        WorkspaceManifest.checkPeers({ catalog: { kit: '0.4.6-1' }, peers, presetVersions: own }),
      ).toContain('a prerelease');
      // A release below the range.
      expect(
        WorkspaceManifest.checkPeers({ catalog: { kit: '0.3.9' }, peers, presetVersions: own }),
      ).toBe('the monorepo pins kit 0.3.9, but the preset needs ^0.4.0 - move the catalog first');
      // Not a version at all.
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { kit: 'workspace:*' },
          peers,
          presetVersions: own,
        }),
      ).toContain('not a version');
    });

    test('a caret pin is not equal to the bare version the preset lists, so it is checked as today', () => {
      const message = WorkspaceManifest.checkPeers({
        catalog: { kit: '^0.4.6-0' },
        peers: { kit: '^0.4.0' },
        presetVersions: own,
      });

      expect(message).toContain('kit ^0.4.6-0');
      expect(message).toContain('a prerelease');
    });

    test('a peer for a package the preset does not list is checked as today', () => {
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { other: '0.4.6-0' },
          peers: { other: '^0.4.0' },
          presetVersions: own,
        }),
      ).toContain('a prerelease');
    });

    test('the range || exact form keeps working', () => {
      expect(
        WorkspaceManifest.checkPeers({
          catalog: { kit: '0.4.6-0' },
          peers: { kit: '^0.4.0 || 0.4.6-0' },
          presetVersions: { dependencies: {}, devDependencies: {} },
        }),
      ).toBeUndefined();
    });
  });

  test('AppsBlock.parse reads back the block AppsBlock.render wrote, around any user lines', () => {
    const source = `import x from 'y';\n${AppsBlock.render({ block: BLOCK })}\nexport default { project: { packages: [...apps.packages, { dir: 'w' }] } };\n`;

    expect(AppsBlock.parse({ source })).toEqual({ ok: true, block: BLOCK });
  });

  test('AppsBlock.parse tells a missing block from one that is no longer JSON', () => {
    expect(AppsBlock.parse({ source: 'export default {};\n' })).toEqual({
      ok: false,
      reason: 'missing',
    });

    const edited = AppsBlock.render({ block: BLOCK }).replace('"layout"', 'layout');

    expect(AppsBlock.parse({ source: edited })).toEqual({ ok: false, reason: 'invalid' });

    stderr.claim({
      parts: ['[AppsBlock.parse] the vulcan:apps block is not JSON | JSON Parse error'],
    });
  });

  test('AppsBlock.addBullet inserts one bullet after the last bullet under Apps and leaves the rest', () => {
    const source =
      '# p knowledge\n\nA hand-written paragraph.\n\n## Apps\n\n- [a](packages/a.md) - first\n- [b](packages/b.md) - second\n\n## Notes\n\nMine.\n- [z](z.md) - not an app\n';
    const next = AppsBlock.addBullet({ source, app: { name: 'c', summary: 'third' } });

    expect(next).toBe(
      '# p knowledge\n\nA hand-written paragraph.\n\n## Apps\n\n- [a](packages/a.md) - first\n- [b](packages/b.md) - second\n- [c](packages/c.md) - third\n\n## Notes\n\nMine.\n- [z](z.md) - not an app\n',
    );
  });

  test('AppsBlock.addBullet adds an Apps section when the index has none', () => {
    expect(
      AppsBlock.addBullet({ source: '# p\n\nText.\n', app: { name: 'c', summary: 'third' } }),
    ).toBe('# p\n\nText.\n\n## Apps\n\n- [c](packages/c.md) - third\n');
  });

  test('AppsBlock.addBullet puts the first bullet under an empty Apps heading', () => {
    expect(
      AppsBlock.addBullet({
        source: '## Apps\n\n## Notes\n',
        app: { name: 'c', summary: 'third' },
      }),
    ).toBe('## Apps\n\n- [c](packages/c.md) - third\n\n## Notes\n');
  });

  test('AppsBlock.addBullet does not repeat a bullet the index already has', () => {
    const source = '## Apps\n\n- [c](packages/c.md) - by hand\n';

    expect(AppsBlock.addBullet({ source, app: { name: 'c', summary: 'third' } })).toBe(source);
  });

  test('WorkspaceDocs.filePresetWarning names the file: entry for a file: preset and stays silent for npm', () => {
    const warning = WorkspaceDocs.filePresetWarning({
      spec: { range: 'file:/abs/preset' },
      packageName: '@fixture/backend',
    });

    expect(warning).toContain('@fixture/backend');
    expect(warning).toContain('file:/abs/preset');
    expect(warning).toContain('not portable');
    expect(
      WorkspaceDocs.filePresetWarning({
        spec: { packageName: '@fixture/backend', range: 'latest' },
        packageName: '@fixture/backend',
      }),
    ).toBeUndefined();
  });

  test('app manifest uses catalog: for every dependency and pins the preset package', () => {
    const manifest = JSON.parse(
      WorkspaceManifest.renderApp({
        app: 'core-api',
        preset: PRESET,
        presetPackage: { name: '@venizia/widget', version: '0.2.2' },
        root: FORMAT_ROOT,
      }),
    );

    expect(manifest.name).toBe('core-api');
    expect(manifest.private).toBe(true);
    expect(manifest.dependencies).toEqual({
      '@venizia/widget': 'catalog:',
      '@venizia/widget-boot': 'catalog:',
      hono: 'catalog:',
    });
    expect(manifest.devDependencies).toEqual({ typescript: 'catalog:' });
    expect(manifest.scripts).toEqual({ dev: 'bun run src/index.ts' });
  });

  test('the config reads the recorded presets from the block', () => {
    expect(projectModule({ project: 'my-product', key: 'TEST', block: BLOCK })).toContain(
      'presets: apps.presets,',
    );
  });

  test('a block records the presets its apps came from and reads back as written; one without the presets list is not a block', () => {
    const withPresets: IAppsBlock = {
      ...BLOCK,
      presets: [{ spec: 'ignis', side: 'backend', summary: 'An IGNIS API.' }],
    };

    expect(AppsBlock.parse({ source: AppsBlock.render({ block: withPresets }) })).toEqual({
      ok: true,
      block: withPresets,
    });
    expect(AppsBlock.parse({ source: AppsBlock.render({ block: BLOCK }) })).toEqual({
      ok: true,
      block: BLOCK,
    });
    expect(
      AppsBlock.parse({
        source: AppsBlock.render({ block: BLOCK }).replace('"presets"', '"others"'),
      }),
    ).toEqual({ ok: false, reason: AppsBlockProblems.INVALID });
  });

  test('a block with a shared summary on a preset and a presetType on a package reads back as written', () => {
    const withShared: IAppsBlock = {
      ...BLOCK,
      packages: [
        ...BLOCK.packages,
        { dir: 'money', name: '@p/money', path: 'libs/money', type: 'lib', presetType: 'shared' },
        {
          dir: 'feature',
          name: '@p/feature',
          path: 'libs/feature',
          type: 'lib',
          presetType: 'lib',
        },
      ],
      presets: [
        { spec: 'ignis', side: 'backend', summary: 'An API.', lib: 'A lib.', shared: 'Types.' },
      ],
    };

    expect(AppsBlock.parse({ source: AppsBlock.render({ block: withShared }) })).toEqual({
      ok: true,
      block: withShared,
    });
  });

  test('a package with a presetType that is neither lib nor shared makes the block invalid', () => {
    const bad = AppsBlock.render({ block: BLOCK }).replace(
      '"path": "services/core-api"',
      '"path": "services/core-api", "presetType": "app"',
    );

    expect(bad).toContain('"presetType": "app"');
    expect(AppsBlock.parse({ source: bad })).toEqual({ ok: false, reason: 'invalid' });
  });

  test('a preset whose shared is not a string makes the block invalid', () => {
    const bad = AppsBlock.render({ block: BLOCK }).replace(
      '"sources"',
      '"presets": [{ "spec": "ignis", "side": "backend", "summary": "s", "shared": 1 }],\n  "sources"',
    );

    expect(AppsBlock.parse({ source: bad })).toEqual({ ok: false, reason: 'invalid' });
  });

  test('a presets entry that is not { spec, side, summary } makes the block invalid', () => {
    const bad = AppsBlock.render({ block: BLOCK }).replace(
      '"sources"',
      '"presets": [{ "spec": 1 }],\n  "sources"',
    );

    expect(AppsBlock.parse({ source: bad })).toEqual({ ok: false, reason: 'invalid' });
  });

  test('PresetRecord.record adds a preset once and refreshes one that is already there', () => {
    const once = PresetRecord.record({
      block: BLOCK,
      preset: { spec: 'ignis', side: 'backend', summary: 'old' },
    });
    const again = PresetRecord.record({
      block: once,
      preset: { spec: 'ignis', side: 'backend', summary: 'new' },
    });
    const other = PresetRecord.record({
      block: again,
      preset: { spec: 'ardor', side: 'frontend', summary: 'An admin.' },
    });

    expect(once.presets).toEqual([{ spec: 'ignis', side: 'backend', summary: 'old' }]);
    expect(again.presets).toEqual([{ spec: 'ignis', side: 'backend', summary: 'new' }]);
    expect(
      other.presets?.map((item) => {
        return item.spec;
      }),
    ).toEqual(['ignis', 'ardor']);
  });

  test('PresetRecord.presetSpecOf records a package spec as typed and a file: spec relative to the project', () => {
    expect(PresetRecord.presetSpecOf({ value: 'ignis', root: '/work/p', cwd: '/work/p' })).toBe(
      'ignis',
    );
    expect(
      PresetRecord.presetSpecOf({ value: '@acme/kit@1.2.0', root: '/work/p', cwd: '/work/p' }),
    ).toBe('@acme/kit@1.2.0');
    expect(
      PresetRecord.presetSpecOf({ value: 'file:../kit', root: '/work/p', cwd: '/work/p' }),
    ).toBe('file:../kit');
    expect(
      PresetRecord.presetSpecOf({ value: 'file:./presets/api', root: '/work/p', cwd: '/work/p' }),
    ).toBe('file:presets/api');
    expect(
      PresetRecord.presetSpecOf({ value: 'file:/work/other/kit', root: '/work/p', cwd: '/work/p' }),
    ).toBe('file:../other/kit');
  });

  test('config block round-trips through AppsBlock.replace', () => {
    const source = projectModule({ project: 'my-product', key: 'TEST', block: BLOCK });

    expect(source).toContain("name: 'my-product'");
    expect(source).toContain('satisfies VulcanConfig.ProjectType');

    const next = AppsBlock.replace({
      source,
      block: { ...BLOCK, layout: { ...BLOCK.layout, frontend: 'web' } },
    });

    expect(next).toContain('"frontend": "web"');
    expect(next?.split('vulcan:apps:start').length).toBe(2);
  });

  test('the config init writes leaves the agents to each developer', () => {
    expect(projectModule({ project: 'my-product', key: 'TEST', block: BLOCK })).not.toContain(
      'agents',
    );
  });

  test('AppsBlock.replace keeps what the user wrote outside the markers', () => {
    const source = projectModule({ project: 'my-product', key: 'TEST', block: BLOCK }).replace(
      '  layout: apps.layout,',
      "  agents: ['claude', 'codex'],\n  layout: apps.layout,",
    );
    const next = AppsBlock.replace({ source, block: { ...BLOCK, packages: [] } });

    expect(next).toContain("agents: ['claude', 'codex']");
    expect(next).toContain('"packages": []');
    // The block is exported for knowledge.mts, and a rewrite keeps it so.
    expect(next).toContain('export const apps = ');
  });

  test('AppsBlock.replace returns undefined when the markers are gone', () => {
    expect(AppsBlock.replace({ source: 'export default {};\n', block: BLOCK })).toBeUndefined();
  });

  test('AppsBlock.replace returns undefined when the markers are swapped', () => {
    const source = projectModule({ project: 'my-product', key: 'TEST', block: BLOCK });
    const swapped = source
      .replace('// vulcan:apps:end', '// TMP')
      .replace(/\/\/ vulcan:apps:start[^\n]*/, '// vulcan:apps:end')
      .replace('// TMP', '// vulcan:apps:start - moved');

    expect(AppsBlock.replace({ source: swapped, block: BLOCK })).toBeUndefined();
  });

  test('knowledge index links every app and has no scaffold marker', () => {
    const index = WorkspaceDocs.renderKnowledgeIndex({
      project: 'my-product',
      apps: [{ name: 'core-api', summary: 'A fixture backend.' }],
    });

    expect(index).toContain("okf_version: '0.2'");
    expect(index).toContain('[core-api](packages/core-api.md)');
    expect(index).not.toContain('vulcan:scaffold');
  });

  test('the app concept names its folder, side and preset package', () => {
    const concept = WorkspaceDocs.renderAppConcept({
      app: { name: 'core-api', side: 'backend', folder: 'services' },
      summary: 'A fixture backend.',
      presetPackage: '@venizia/widget',
    });

    expect(concept).toContain('type: Package');
    expect(concept).toContain('resource: services/core-api');
    expect(concept).toContain('tags: [packages, backend]');
    expect(concept).toContain('@venizia/widget');
  });

  // An agent took a one-line page for a spec; the page says it is not one and names the lookups.
  test('the app concept says it is a summary and points at the atlas lookups of its side', () => {
    const backend = WorkspaceDocs.renderAppConcept({
      app: { name: 'core-api', side: 'backend', folder: 'services' },
      summary: 'A fixture backend.',
      presetPackage: '@venizia/widget',
    });
    const frontend = WorkspaceDocs.renderAppConcept({
      app: { name: 'web', side: 'frontend', folder: 'apps' },
      summary: 'A fixture frontend.',
      presetPackage: '@venizia/widget',
    });

    expect(backend).toContain('a summary, not a spec');
    expect(backend).toContain('## How things are done here');
    expect(backend).toContain('`search` "controller routes"');
    expect(backend).toContain('`symbol`');
    expect(backend).toContain('`presets`');
    expect(frontend).toContain('`search` "page resource"');
    expect(frontend).not.toContain('controller routes');
  });

  test('the lib concept points at the lookups of a library', () => {
    const lib = WorkspaceDocs.renderLibConcept({
      name: 'money',
      path: 'libs/money',
      summary: 'A fixture library.',
      presetPackage: '@venizia/widget',
    });

    expect(lib).toContain('a summary, not a spec');
    expect(lib).toContain('`search` "library exports"');
    expect(lib).toContain('`symbol`');
  });

  test.each([
    ["A fixture: it's one line", 'single quote'],
    ["Don't say 'no' to it's", 'more single than double'],
    ['A "quoted" word: and a \\ backslash', 'double quotes'],
  ])('a one-line summary (%s) is written as the formatter writes it and parses back', (summary) => {
    const concept = WorkspaceDocs.renderAppConcept({
      app: { name: 'core-api', side: 'backend', folder: 'services' },
      summary,
      presetPackage: '@venizia/widget',
    });
    const { yaml } = OkfFrontmatter.split({ text: concept });
    const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });

    expect(parsed.ok && parsed.data.description).toBe(summary);
  });

  test('a summary with a newline, a colon and quotes still gives frontmatter that parses', () => {
    const summary = 'Line one: a "quoted" part\nline two # not a comment, [brackets] & more';
    const concept = WorkspaceDocs.renderAppConcept({
      app: { name: 'core-api', side: 'backend', folder: 'services' },
      summary,
      presetPackage: '@venizia/widget',
    });
    const { yaml } = OkfFrontmatter.split({ text: concept });
    const parsed = OkfFrontmatter.parseMapping({ yaml: yaml ?? '' });

    expect(parsed.ok).toBe(true);
    expect(parsed.ok && parsed.data.description).toBe(summary);
    expect(parsed.ok && parsed.data.type).toBe('Package');
    expect(parsed.ok && parsed.data.resource).toBe('services/core-api');
    expect(parsed.ok && parsed.data.tags).toEqual(['packages', 'backend']);
  });

  test('a multi-line summary stays on one line in the knowledge index', () => {
    const index = WorkspaceDocs.renderKnowledgeIndex({
      project: 'my-product',
      apps: [{ name: 'core-api', summary: 'First line\nsecond line' }],
    });

    expect(index).toContain('- [core-api](packages/core-api.md) - First line second line');
  });

  test('ports: the preferred one when free, the next free otherwise; read from .env.example', () => {
    expect(PortRegistry.pick({ preferred: 3000, used: [] })).toBe(3000);
    expect(PortRegistry.pick({ preferred: 3000, used: [3000, 3001] })).toBe(3002);
    expect(PortRegistry.read({ envExample: 'X=1\nAPP_ENV_SERVER_PORT=3001\n' })).toBe(3001);
    expect(PortRegistry.read({ envExample: 'X=1\n' })).toBeUndefined();
  });

  test('AppsBlock.render is valid JSON between the markers', () => {
    const block = AppsBlock.render({ block: BLOCK });
    const json = block
      .split('\n')
      .slice(2, -1)
      .join('\n')
      .replace(/^const apps = /, '')
      .replace(/;$/, '');

    expect(JSON.parse(json)).toEqual(BLOCK);
  });

  test('AppsBlock.render tells bun fmt to leave the JSON as written, just above the declaration', () => {
    const lines = AppsBlock.render({ block: BLOCK }).split('\n');

    expect(lines[1]).toBe('// prettier-ignore');
    expect(lines[2]).toMatch(/^const apps = /);
  });
});

afterAll(removeProjects);

describe('rendered manifests are sorted the way bun fmt wants', () => {
  const LIB = {
    name: '@acme/billing',
    lib: {
      scripts: { typecheck: 'bun check', lint: 'devz lint' },
      dependencies: { zod: '^4', '@acme/kit': '1.0.0' },
      devDependencies: { typescript: '^7.1.2' },
      peerDependencies: { react: '^19' },
      imports: { '#/*': './src/*' },
      exports: { '.': './src/index.ts' },
      packageFields: { description: 'Billing', type: 'module', sideEffects: false },
    },
  };

  const accepted = (opts: { text: string }): { code: number; output: string } => {
    return checkManifests({
      root: createProject({
        files: {
          '.configs/formatters/fmt.toml': ProjectScaffold.renderTemplate({
            template: 'fmt.toml',
            name: 'demo',
          }),
          'package.json': opts.text,
        },
      }),
    });
  };

  test('the root manifest', () => {
    const text = WorkspaceManifest.renderRoot({
      project: 'my-product',
      workspaces: ['services/*', 'libs/*'],
      catalog: { zod: '^4', hono: '^4' },
      vulcanVersion: '0.3.0',
      root: FORMAT_ROOT,
    });

    expect(accepted({ text }).code, accepted({ text }).output).toBe(0);
  });

  test('an app manifest', () => {
    const text = WorkspaceManifest.renderApp({
      app: 'core-api',
      preset: { ...PRESET, urls: ['http://localhost:3000'], imports: { '#/*': './src/*' } },
      presetPackage: { name: '@fixture/backend', version: '1.0.0' },
      root: FORMAT_ROOT,
    });

    expect(accepted({ text }).code, accepted({ text }).output).toBe(0);
  });

  test('a library manifest, whatever order the lib preset passes its fields in', () => {
    const text = WorkspaceManifest.renderLib({ ...LIB, root: FORMAT_ROOT });

    expect(Object.keys(JSON.parse(text))[0]).toBe('name');
    expect(accepted({ text }).code, accepted({ text }).output).toBe(0);
    expect(JSON.parse(text)).toEqual(
      expect.objectContaining({ description: 'Billing', type: 'module', sideEffects: false }),
    );
  });
});
