import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VulcanConfigSchema } from '../../config/index.ts';
import { RuleChecks } from '../../doctor/rule-checks.ts';
import { ManifestConstants, ProjectManifest } from '../../manifest/index.ts';
import { git, initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const CONFIG_TEXT = `export default { project: { name: 'acme', packages: [{ dir: 'kernel', name: '@x/kernel' }], key: 'ACME' }, agent: { packs: ['venizia'] }, guard: { outside: 'deny' }, board: { events: { hooks: { use: true } } }, knowledge: { atlas: { index: { keys: ['RO71nPFQIg09uea7CNjO1QwvEOtD85330LwiiD0cPSQ='] } } } };
`;

const project = (opts: { legacy?: string } = {}): string => {
  return createProject({
    files: {
      '.configs/vulcan.config.mts': CONFIG_TEXT,
      'package.json': '{ "name": "@x/acme-workspace" }',
      '.gitignore': 'node_modules\n',
      ...(opts.legacy === undefined ? {} : { [ManifestConstants.LEGACY_FILE]: opts.legacy }),
    },
  });
};

const configOf = (root: string) => {
  const parsed = VulcanConfigSchema.parse({
    name: 'acme',
    packages: [{ dir: 'kernel', name: '@x/kernel' }],
    events: { hooks: { use: true } },
    project: { key: 'ACME' },
    guard: { outside: 'deny' },
    atlas: { index: { keys: ['RO71nPFQIg09uea7CNjO1QwvEOtD85330LwiiD0cPSQ='] } },
  });

  return { root, config: parsed };
};

describe('the descriptor and the local manifest', () => {
  test('the descriptor holds only what atlas and the wiki read, with the values and the order of the manifest', () => {
    const root = project();
    const whole = JSON.parse(ProjectManifest.render(configOf(root)));
    const descriptor = JSON.parse(ProjectManifest.renderDescriptor(configOf(root)));

    expect(Object.keys(descriptor)).toEqual(
      Object.keys(whole).filter((key) => {
        return ManifestConstants.DESCRIPTOR_KEYS.includes(key);
      }),
    );

    const descriptorKeys = Object.keys(descriptor);

    for (const key of descriptorKeys) {
      expect(descriptor[key], key).toEqual(whole[key]);
    }

    for (const policy of ['guard', 'events', 'project', 'rules']) {
      expect(whole[policy], `${policy} is in the manifest`).toBeDefined();
      expect(descriptor[policy], `${policy} is not in the descriptor`).toBeUndefined();
    }

    expect(descriptor.packages).toHaveLength(1);
    expect(descriptor.theme).toBeDefined();
  });

  test('sync writes the local manifest, the descriptor, and a data-only copy of the descriptor at the old path', () => {
    const root = project();
    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.FILE))).toBe(true);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(true);
    expect(readFileSync(join(root, ManifestConstants.LEGACY_FILE), 'utf8')).toBe(
      readFileSync(join(root, ManifestConstants.DESCRIPTOR_FILE), 'utf8'),
    );
    expect(
      Object.keys(JSON.parse(readFileSync(join(root, ManifestConstants.LEGACY_FILE), 'utf8'))),
    ).not.toContain('guard');
    expect(JSON.parse(readFileSync(join(root, ManifestConstants.FILE), 'utf8')).guard.outside).toBe(
      'deny',
    );
  });

  test('an old manifest (the earlier release, with policy) is replaced by the data-only copy, never removed', () => {
    const root = project({ legacy: '{"old":true,"guard":{"outside":"ask"}}\n' });
    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });
    const copy = JSON.parse(readFileSync(join(root, ManifestConstants.LEGACY_FILE), 'utf8'));

    expect(run.code, run.stderr).toBe(0);
    expect(copy.old).toBeUndefined();
    expect(copy.guard).toBeUndefined();
    expect(copy.name).toBe('acme');
  });

  test('doctor names the temporary copy: missing or stale, commit it', () => {
    const root = project();
    const found = RuleChecks.checkManifest({
      root,
      config: configOf(root).config,
      configFile: '.configs/vulcan.config.mts',
    }).filter((entry) => {
      return entry.file === ManifestConstants.LEGACY_FILE;
    });

    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('temporary copy');
    expect(found[0]?.message).toContain('commit it');
  });

  test('doctor asks for the descriptor to be committed and the local manifest only to be synced', () => {
    const root = project();
    const found = RuleChecks.checkManifest({
      root,
      config: configOf(root).config,
      configFile: '.configs/vulcan.config.mts',
    });
    const local = found.find((entry) => {
      return entry.file === ManifestConstants.FILE;
    });
    const descriptor = found.find((entry) => {
      return entry.file === ManifestConstants.DESCRIPTOR_FILE;
    });

    expect(local?.message).toContain('missing');
    expect(local?.message).not.toContain('commit');
    expect(descriptor?.message).toContain('commit it');
  });
});

describe('a repository that publishes no package has no descriptor', () => {
  const APP_CONFIG = "export default { project: { name: 'shop' }, guard: { outside: 'deny' } };\n";

  const app = (files: Record<string, string> = {}): string => {
    return createProject({
      files: {
        '.configs/vulcan.config.mts': APP_CONFIG,
        'package.json': '{ "name": "shop" }',
        '.gitignore': 'node_modules\n.agents/local/\n',
        ...files,
      },
    });
  };

  const appConfig = (root: string) => {
    return {
      root,
      config: VulcanConfigSchema.parse({ name: 'shop', guard: { outside: 'deny' } }),
      configFile: '.configs/vulcan.config.mts',
    };
  };

  test('publishing is signing the atlas index, or tracking the descriptor already', () => {
    const tracked = app({ [ManifestConstants.DESCRIPTOR_FILE]: '{}\n' });

    initRepo({ cwd: tracked });

    expect(ProjectManifest.publishes(configOf(app()))).toBe(true);
    const untracked = app();

    initRepo({ cwd: untracked });

    expect(ProjectManifest.publishes(appConfig(untracked))).toBe(false);
    // Not a repository (no .git above the folder): there is nothing to track, so it publishes only by signing.
    expect(ProjectManifest.publishes(appConfig(app()))).toBe(false);
    // A .git that git cannot read: git cannot say, so the descriptor is kept written, never dropped on a guess.
    const broken = app();

    mkdirSync(join(broken, '.git'));

    expect(ProjectManifest.publishes(appConfig(broken))).toBe(true);
    expect(ProjectManifest.publishes(appConfig(tracked))).toBe(true);
  });

  test('sync writes only the local manifest', () => {
    const root = app();

    initRepo({ cwd: root });

    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.FILE))).toBe(true);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(false);
    expect(existsSync(join(root, ManifestConstants.LEGACY_FILE))).toBe(false);
    expect(RuleChecks.checkManifest(appConfig(root))).toEqual([]);
  });

  test('a descriptor left untracked by an earlier sync is deleted; doctor asks for the sync until then', () => {
    const root = app({
      [ManifestConstants.DESCRIPTOR_FILE]: '{}\n',
      [ManifestConstants.LEGACY_FILE]: '{}\n',
    });

    initRepo({ cwd: root });
    git({
      cwd: root,
      args: [
        'rm',
        '-q',
        '--cached',
        ManifestConstants.DESCRIPTOR_FILE,
        ManifestConstants.LEGACY_FILE,
      ],
    });

    expect(
      RuleChecks.checkManifest(appConfig(root)).map((entry) => {
        return entry.message;
      }),
    ).toContainEqual(expect.stringContaining('left from an earlier sync'));

    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(false);
    expect(existsSync(join(root, ManifestConstants.LEGACY_FILE))).toBe(false);
  });

  test('a folder that is not a git repository gets the local manifest only', () => {
    const root = app();
    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.FILE))).toBe(true);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(false);
    expect(existsSync(join(root, ManifestConstants.LEGACY_FILE))).toBe(false);
    expect(RuleChecks.checkManifest(appConfig(root))).toEqual([]);
  });

  test('a descriptor in a folder that is not a git repository is left, with one note, and doctor stays silent', () => {
    const root = app({
      [ManifestConstants.DESCRIPTOR_FILE]: '{}\n',
      [ManifestConstants.LEGACY_FILE]: '{}\n',
    });
    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });
    const notes = (run.stdout + run.stderr).split('not a repository: ').length - 1;

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(true);
    expect(existsSync(join(root, ManifestConstants.LEGACY_FILE))).toBe(true);
    expect(notes).toBe(1);
    expect(run.stdout + run.stderr).toContain('delete them by hand');
    expect(RuleChecks.checkManifest(appConfig(root))).toEqual([]);
  });

  test('a descriptor is never deleted when git cannot say whether it is tracked', () => {
    const root = app({ [ManifestConstants.DESCRIPTOR_FILE]: '{}\n' });

    initRepo({ cwd: root });
    git({ cwd: root, args: ['rm', '-q', '--cached', ManifestConstants.DESCRIPTOR_FILE] });
    writeFileSync(join(root, '.git', 'index'), 'not an index');

    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });

    expect(run.code, run.stderr).toBe(0);
    expect(existsSync(join(root, ManifestConstants.DESCRIPTOR_FILE))).toBe(true);
  });

  test('a source with no signing keys that tracks its descriptor keeps it written, and doctor never asks to untrack it', () => {
    const root = app({ [ManifestConstants.DESCRIPTOR_FILE]: '{}\n' });

    initRepo({ cwd: root });

    const run = runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });
    const descriptor = JSON.parse(
      readFileSync(join(root, ManifestConstants.DESCRIPTOR_FILE), 'utf8'),
    );

    expect(run.code, run.stderr).toBe(0);
    expect(descriptor.name).toBe('shop');
    expect(existsSync(join(root, ManifestConstants.LEGACY_FILE))).toBe(true);
    expect(RuleChecks.checkManifest(appConfig(root))).toEqual([]);
    expect(run.stderr).not.toContain('git rm --cached');
  });
});
