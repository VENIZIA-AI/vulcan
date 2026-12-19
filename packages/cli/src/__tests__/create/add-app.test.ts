import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { ConfigGroups } from '../../config/groups.ts';
import { ConfigLoader, ProjectPackages } from '../../config/index.ts';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { checkManifests } from '../helpers/format.helper.ts';
import { copyWithFields, copyWithUrls } from '../helpers/preset.helper.ts';
import { createProject, packFolder, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const FIXTURES = join(import.meta.dir, '..', 'fixtures');

const BACKEND_PATH = join(FIXTURES, 'preset-backend');

const FRONTEND_PATH = join(FIXTURES, 'preset-frontend');

const BACKEND = `file:${BACKEND_PATH}`;

const FRONTEND = `file:${FRONTEND_PATH}`;

const ENV = { VULCAN_NO_INSTALL: '1' };

const monorepo = (opts: { backend?: string } = {}): string => {
  const parent = createProject({ files: {} });

  runCli({
    args: [
      'project',
      'init',
      '--preset',
      opts.backend ?? BACKEND,
      '--project',
      'p',
      '--key',
      'TEST',
      '--backend-dir',
      'services',
      '--app',
      'core-api',
    ],
    cwd: parent,
    env: ENV,
  });

  return join(parent, 'p');
};

interface IRootJson {
  name?: string;
  workspaces?: string[] | { packages?: string[]; catalog?: Record<string, string> };
  catalog?: Record<string, string>;
}

const readManifest = (opts: { root: string }): IRootJson => {
  return JSON.parse(readFileSync(join(opts.root, 'package.json'), 'utf8'));
};

/** The catalog wherever the manifest keeps it. */
const catalogOf = (opts: { manifest: IRootJson }): Record<string, string> => {
  const { workspaces } = opts.manifest;

  return opts.manifest.catalog ?? (Array.isArray(workspaces) ? {} : (workspaces?.catalog ?? {}));
};

const writeManifest = (opts: { root: string; manifest: IRootJson }): void => {
  return writeFileSync(
    join(opts.root, 'package.json'),
    `${JSON.stringify(opts.manifest, null, 2)}\n`,
  );
};

/** Everything outside the vulcan:apps markers: what add must leave byte for byte. */
const outsideBlock = (opts: { source: string }): string => {
  const start = opts.source.indexOf('// vulcan:apps:start');
  const end = opts.source.indexOf('// vulcan:apps:end');

  return opts.source.slice(0, start) + opts.source.slice(end + '// vulcan:apps:end'.length);
};

describe('vulcan package add --preset', () => {
  test('every package.json is sorted for bun fmt right after init and after add', () => {
    const root = monorepo();

    expect(checkManifests({ root }).code, checkManifests({ root }).output).toBe(0);

    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--api',
        'core-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(existsSync(join(root, 'web/admin/package.json'))).toBe(true);
    expect(checkManifests({ root }).code, checkManifests({ root }).output).toBe(0);
  });

  test('{{appPath}} is the new app folder from the root, for a frontend in its own folder', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'apps',
        '--app',
        'web',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(readFileSync(join(root, 'apps/web/.configs/builders/Dockerfile'), 'utf8')).toBe(
      'COPY apps/web/package.json ./apps/web/package.json\n',
    );
  });

  test('add never writes the root .dockerignore, and leaves one that exists', () => {
    const root = monorepo();
    const file = join(root, '.dockerignore');

    writeFileSync(file, 'mine\n');
    runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });
    expect(readFileSync(file, 'utf8')).toBe('mine\n');
  });

  test('a frontend lands in a new folder, wired to the chosen backend', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--api',
        'core-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(readFileSync(join(root, 'web/admin/vite.config.ts'), 'utf8')).toContain(
      "proxy: 'http://localhost:3000'",
    );

    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

    expect(manifest.workspaces.packages).toEqual(['services/*', 'web/*']);

    const config = readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8');

    expect(config).toContain('"frontend": "web"');
    expect(config).toContain('"backend": "services"');
    expect(config).toContain('"path": "web/admin"');
    expect(config).toContain('"path": "services/core-api"');
    expect(existsSync(join(root, '.agents/knowledge/packages/admin.md'))).toBe(true);

    const index = readFileSync(join(root, '.agents/knowledge/index.md'), 'utf8');

    expect(index).toContain('[admin](packages/admin.md)');
    expect(index).toContain('[core-api](packages/core-api.md) - A fixture backend.');
    expect(existsSync(join(root, '.agents/knowledge/log.md'))).toBe(false);
    expect(result.stderr).toContain('skipped  bun install');
    expect(result.stderr).toContain('skipped  vulcan project sync');
  });

  test('a second backend reuses the folder the user chose and takes the next port', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(readFileSync(join(root, 'services/worker/.env.example'), 'utf8')).toBe(
      'APP_ENV_SERVER_PORT=3001',
    );
  });

  test('an app name already taken is refused', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'core-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('core-api already exists');
  });

  test('edited-away block markers: refused with the lines to add by hand', () => {
    const root = monorepo();
    const edited = readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8').replace(
      '// vulcan:apps:start',
      '// gone',
    );

    writeFileSync(join(root, '.configs/vulcan/project.mts'), edited);
    const before = readFileSync(join(root, 'package.json'), 'utf8');
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'the vulcan:apps block is gone from .configs/vulcan.config.mts and .configs/vulcan/project.mts - add by hand:',
    );
    expect(result.stderr).toContain("{ dir: 'worker', name: 'worker', path: 'services/worker' }");
    expect(existsSync(join(root, 'services/worker'))).toBe(false);
    expect(readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8')).toBe(edited);
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(before);
    expect(existsSync(join(root, '.agents/knowledge/packages/worker.md'))).toBe(false);
  });

  test('a block that is no longer JSON is refused and the config is left as it was', () => {
    const root = monorepo();
    const configPath = join(root, '.configs/vulcan/project.mts');
    const edited = readFileSync(configPath, 'utf8').replace('"layout"', 'layout');

    writeFileSync(configPath, edited);
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is not the JSON vulcan wrote - add by hand:');
    expect(readFileSync(configPath, 'utf8')).toBe(edited);
    expect(existsSync(join(root, 'services/worker'))).toBe(false);
  });

  test('a catalog outside the preset peer range is refused naming both versions', () => {
    const root = monorepo();
    const manifestPath = join(root, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

    manifest.workspaces.catalog['@fixture/lib'] = '2.0.0';
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const before = readFileSync(manifestPath, 'utf8');
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'the monorepo pins @fixture/lib 2.0.0, but the preset needs ^1.0.0',
    );
    expect(existsSync(join(root, 'web'))).toBe(false);
    expect(readFileSync(manifestPath, 'utf8')).toBe(before);
  });

  test('add accepts the catalog init wrote from a preset built on a prerelease of its own peer', () => {
    const preset = copyWithFields({
      fixture: BACKEND_PATH,
      fields: { dependencies: { x: '0.4.6-0' }, peers: { x: '^0.4.0' } },
    });
    const root = monorepo({ backend: `file:${preset}` });

    expect(catalogOf({ manifest: readManifest({ root }) }).x).toBe('0.4.6-0');

    const result = runCli({
      args: ['package', 'add', '--preset', `file:${preset}`, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(existsSync(join(root, 'services/second-api'))).toBe(true);
  });

  test('add still refuses a prerelease pin that is not the version the preset lists', () => {
    const preset = copyWithFields({
      fixture: BACKEND_PATH,
      fields: { dependencies: { x: '0.4.6-0' }, peers: { x: '^0.4.0' } },
    });
    const root = monorepo({ backend: `file:${preset}` });
    const manifest = readManifest({ root });

    if (typeof manifest.workspaces !== 'object' || Array.isArray(manifest.workspaces)) {
      throw new Error('the init manifest keeps its catalog under workspaces');
    }

    manifest.workspaces.catalog = { ...manifest.workspaces.catalog, x: '0.4.6-1' };
    writeManifest({ root, manifest });

    const result = runCli({
      args: ['package', 'add', '--preset', `file:${preset}`, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('the monorepo pins x 0.4.6-1, a prerelease');
    expect(existsSync(join(root, 'services/second-api'))).toBe(false);
  });

  test('outside a monorepo with a layout, add is refused', () => {
    const root = createProject({ files: { 'package.json': '{ "name": "x" }' } });
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'a'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'vulcan package add: run it at the root of a monorepo vulcan project init created',
    );
  });

  test('add ends with the Next block: make dev and every app at its port', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain(
      'Done. web/admin is added. Next:\n  make dev\n  open http://localhost:3000\n  open http://localhost:5173\n',
    );
  });

  test('the Next block lists the urls of every app, the ones init recorded included', () => {
    const backend = copyWithUrls({ fixture: BACKEND_PATH, urls: ['/api/hello'] });
    const frontend = copyWithUrls({ fixture: FRONTEND_PATH, urls: ['/dashboard', '/login'] });
    const root = monorepo({ backend: `file:${backend}` });
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        `file:${frontend}`,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--api',
        'core-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.stderr).toContain(
      'Next:\n  make dev\n  open http://localhost:3000/api/hello\n  open http://localhost:5173/dashboard\n  open http://localhost:5173/login\n',
    );
  });

  test('the preset imports reach the new app manifest, values verbatim', () => {
    const imports = { '#src/*.json': './src/*.json', '#src/*': './src/*.js' };
    const preset = copyWithFields({ fixture: BACKEND_PATH, fields: { imports } });
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', `file:${preset}`, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });
    const manifest = JSON.parse(
      readFileSync(join(root, 'services/second-api/package.json'), 'utf8'),
    );

    expect(result.code).toBe(0);
    expect(manifest.imports).toEqual(imports);
  });

  test('a preset without imports leaves no imports key in the new app manifest', () => {
    const root = monorepo();

    runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    const manifest = JSON.parse(
      readFileSync(join(root, 'services/second-api/package.json'), 'utf8'),
    );

    expect('imports' in manifest).toBe(false);
  });

  test('a preset import key without # is refused and no app is written', () => {
    const preset = copyWithFields({
      fixture: BACKEND_PATH,
      fields: { imports: { 'src/*': './src/*.js' } },
    });
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', `file:${preset}`, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('src/*');
    expect(existsSync(join(root, 'services/second-api'))).toBe(false);
  });

  test('the preset an app comes from is recorded once, and a new kind of preset is added beside it', () => {
    const root = monorepo();

    runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });
    runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    runCli({ args: ['project', 'sync', '--agents', 'none'], cwd: root });

    const manifest = JSON.parse(
      readFileSync(join(root, '.agents/local/vulcan.manifest.json'), 'utf8'),
    );

    expect(
      manifest.presets.map((item: { side: string }) => {
        return item.side;
      }),
    ).toEqual(['backend', 'frontend']);
    expect(manifest.layout).toMatchObject({ backend: 'services', frontend: 'web' });
  });

  test('a block without the presets list is refused and the config is left as it was', () => {
    const root = monorepo();
    const configPath = join(root, '.configs/vulcan/project.mts');
    const edited = readFileSync(configPath, 'utf8').replace('"presets"', '"others"');

    writeFileSync(configPath, edited);
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is not the JSON vulcan wrote - add by hand:');
    expect(readFileSync(configPath, 'utf8')).toBe(edited);
    expect(existsSync(join(root, 'services/second-api'))).toBe(false);
  });

  test('a new app on a taken port prints the port it was given', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.stderr).toContain('open http://localhost:3000\n  open http://localhost:3001\n');
  });

  test('an npm preset with --app missing is refused before the install is tried', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', '@fixture/none', '--frontend-dir', 'web', '--no-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('say what to create');
    expect(result.stderr).not.toContain('needs an install');
  });

  test('an npm preset for a frontend without --api or --no-api is refused before the install', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        '@fixture/none',
        '--frontend-dir',
        'web',
        '--app',
        'admin',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing --api <app> or --no-api');
    expect(result.stderr).not.toContain('needs an install');
  });

  test('an npm preset whose side has no folder yet is refused before the install, naming the flag', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', '@fixture/none', '--app', 'admin', '--no-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing --frontend-dir');
    expect(result.stderr).not.toContain('needs an install');
  });

  test('an npm preset that names nothing about its side is not refused early', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', '@fixture/none', '--app', 'second-api'],
      cwd: root,
      env: ENV,
    });

    expect(result.stderr).toContain('needs an install');
  });

  test('a frontend without --api or --no-api and no terminal is refused naming both', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', FRONTEND, '--frontend-dir', 'web', '--app', 'admin'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing --api <app> or --no-api');
    expect(existsSync(join(root, 'web'))).toBe(false);
  });

  test('--api names an app that is not a backend app: refused', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--api',
        'nope',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("--api 'nope' is not a backend app");
    expect(existsSync(join(root, 'web'))).toBe(false);
  });

  test('a folder the config does not list yet joins the side as a list', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--backend-dir', 'apps', '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(existsSync(join(root, 'apps/worker/package.json'))).toBe(true);
    const config = readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8');

    expect(config).toContain('"services",');
    expect(config).toContain('"apps"');
  });

  test('neither --app nor --lib is refused with both commands, and nothing is written', () => {
    const root = monorepo();
    const result = runCli({ args: ['package', 'add', '--preset', BACKEND], cwd: root, env: ENV });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('say what to create');
    expect(result.stderr).toContain('--app <name>');
    expect(result.stderr).toContain('--lib <name>');
  });

  test('a flag that takes a name but has none is an error naming it', () => {
    const root = monorepo();
    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--lib'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--lib needs a name');
  });

  test('an npm preset outside the peer range leaves the monorepo untouched', () => {
    const root = monorepo();
    const manifestPath = join(root, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

    manifest.workspaces.catalog['@fixture/lib'] = '2.0.0';
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const before = readFileSync(manifestPath, 'utf8');
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        `@fixture/frontend@file:${packFolder({ folder: FRONTEND_PATH })}`,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: { VULCAN_NO_INSTALL: '0' },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('the monorepo pins @fixture/lib 2.0.0');
    expect(readFileSync(manifestPath, 'utf8')).toBe(before);
    expect(existsSync(join(root, 'node_modules'))).toBe(false);
    expect(existsSync(join(root, 'web'))).toBe(false);
  });
  test('packages, sources and layout the user added outside the markers are not copied into the block', async () => {
    const root = monorepo();
    const configPath = join(root, '.configs/vulcan/project.mts');
    const edited = readFileSync(configPath, 'utf8')
      .replace('layout: apps.layout,', "layout: { ...apps.layout, shared: 'libs' },")
      .replace(
        'packages: apps.packages,',
        "packages: [...apps.packages, { dir: 'worker', name: 'worker', path: 'services/worker' }],",
      );
    const knowledgePath = join(root, '.configs/vulcan/knowledge.mts');

    writeFileSync(
      knowledgePath,
      readFileSync(knowledgePath, 'utf8').replace(
        'atlas: { sources: apps.sources },',
        "atlas: { sources: [...apps.sources, { name: 'extra', repo: 'example/extra', ref: 'main' }] },",
      ),
    );
    const manifest = readManifest({ root });

    writeFileSync(configPath, edited);
    writeManifest({
      root,
      manifest: {
        ...manifest,
        workspaces: {
          ...(Array.isArray(manifest.workspaces) ? {} : manifest.workspaces),
          packages: ['services/*', 'libs/*'],
        },
      },
    });

    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'billing'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);

    const after = readFileSync(configPath, 'utf8');

    expect(outsideBlock({ source: after })).toBe(outsideBlock({ source: edited }));

    const loaded = await ConfigLoader.load({ root });

    if (!loaded.ok) {
      throw new Error(loaded.error);
    }

    const dirs = ProjectPackages.resolve({ config: loaded.config }).map((entry) => {
      return entry.dir;
    });
    const sourceNames = loaded.config.atlas.sources.map((source) => {
      return source.name;
    });

    expect(dirs.toSorted()).toEqual(['billing', 'core-api', 'worker']);
    expect(sourceNames.toSorted()).toEqual(['extra', 'fixture']);
    expect(loaded.config.layout).toEqual({ backend: 'services', shared: 'libs' });

    const result2 = await DoctorRunner.runChecks({ root });
    const apps = result2.filter((violation) => {
      return violation.check === DoctorChecks.APPS;
    });

    expect(apps).toEqual([]);
  });

  test('array-form workspaces keep every glob and stay an array', () => {
    const root = monorepo();
    const manifest = readManifest({ root });
    const catalog = catalogOf({ manifest });

    writeManifest({
      root,
      manifest: {
        name: manifest.name,
        workspaces: ['services/*', 'libs/*', 'tools/*'],
        catalog,
      },
    });

    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);

    const after = readManifest({ root });

    expect(after.workspaces).toEqual(['services/*', 'libs/*', 'tools/*', 'web/*']);
    expect(after.catalog?.['@fixture/frontend']).toBe(FRONTEND);
    expect(after.workspaces).not.toHaveProperty('catalog');
  });

  test('a top-level catalog next to object-form workspaces stays where it is', () => {
    const root = monorepo();
    const manifest = readManifest({ root });
    const catalog = catalogOf({ manifest });

    writeManifest({
      root,
      manifest: { name: manifest.name, workspaces: { packages: ['services/*'] }, catalog },
    });

    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);

    const after = readManifest({ root });

    expect(after.workspaces).toEqual({ packages: ['services/*', 'web/*'] });
    expect(after.catalog?.['@fixture/frontend']).toBe(FRONTEND);
  });

  test('the peer check reads a top-level catalog too', () => {
    const root = monorepo();
    const manifest = readManifest({ root });

    writeManifest({
      root,
      manifest: {
        name: manifest.name,
        workspaces: ['services/*'],
        catalog: { '@fixture/lib': '2.0.0' },
      },
    });

    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('the monorepo pins @fixture/lib 2.0.0');
  });

  test('the knowledge index keeps everything but one new bullet per added app', () => {
    const root = monorepo();
    const indexPath = join(root, '.agents/knowledge/index.md');
    const written = readFileSync(indexPath, 'utf8');
    const handWritten = `${written.trimEnd()}\n\n## Notes\n\nA paragraph a person wrote.\n`;

    writeFileSync(indexPath, `${handWritten.replace('## Apps', 'Intro by hand.\n\n## Apps')}`);

    for (const app of ['worker', 'billing']) {
      expect(
        runCli({ args: ['package', 'add', '--preset', BACKEND, '--app', app], cwd: root, env: ENV })
          .code,
      ).toBe(0);
    }

    const index = readFileSync(indexPath, 'utf8');

    expect(index).toContain('Intro by hand.');
    expect(index).toContain('## Notes\n\nA paragraph a person wrote.\n');
    expect(index.match(/\[worker\]\(packages\/worker\.md\)/g)).toHaveLength(1);
    expect(index.match(/\[billing\]\(packages\/billing\.md\)/g)).toHaveLength(1);
    expect(index.indexOf('[core-api]')).toBeLessThan(index.indexOf('[worker]'));
    expect(index.indexOf('[worker]')).toBeLessThan(index.indexOf('[billing]'));
    expect(index.indexOf('[billing]')).toBeLessThan(index.indexOf('## Notes'));
  });

  test('a knowledge index without an Apps section gets one', () => {
    const root = monorepo();
    const indexPath = join(root, '.agents/knowledge/index.md');

    writeFileSync(indexPath, '# p\n\nAll by hand.\n');
    runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(readFileSync(indexPath, 'utf8')).toBe(
      '# p\n\nAll by hand.\n\n## Apps\n\n- [worker](packages/worker.md) - A fixture backend.\n',
    );
  });

  test('a folder that is another side folder in the config is refused naming both', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'services',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("frontend folder 'services' is the backend folder");
    expect(existsSync(join(root, 'services/admin'))).toBe(false);
  });

  test('a file: preset warns that the catalog entry is not portable', () => {
    const root = monorepo();
    const result = runCli({
      args: [
        'package',
        'add',
        '--preset',
        FRONTEND,
        '--frontend-dir',
        'web',
        '--app',
        'admin',
        '--no-api',
      ],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain(`file:${FRONTEND_PATH}`);
    expect(result.stderr).toContain('not portable');
  });
});

describe('the vulcan:apps block of a split monorepo', () => {
  const CONFIG = '.configs/vulcan.config.mts';
  const PROJECT = '.configs/vulcan/project.mts';
  const WITH_LIB = `file:${join(FIXTURES, 'preset-with-lib')}`;

  test('add --app and add --lib rewrite project.mts, leave the config file alone, and package diff reads it', () => {
    const root = monorepo({ backend: WITH_LIB });
    const config = readFileSync(join(root, CONFIG), 'utf8');
    const project = readFileSync(join(root, PROJECT), 'utf8');

    expect(project).toContain('vulcan:apps:start');
    expect(config).not.toContain('vulcan:apps:start');

    const app = runCli({
      args: ['package', 'add', '--preset', WITH_LIB, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });
    const lib = runCli({
      args: ['package', 'add', '--preset', WITH_LIB, '--lib', 'billing', '--dir', 'libs'],
      cwd: root,
      env: ENV,
    });
    const after = readFileSync(join(root, PROJECT), 'utf8');

    expect(app.code, app.stderr).toBe(0);
    expect(lib.code, lib.stderr).toBe(0);
    expect(after).toContain('"dir": "worker"');
    expect(after).toContain('"dir": "billing"');
    expect(after).toContain('export const apps = ');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(config);

    const diff = runCli({ args: ['package', 'diff', 'worker'], cwd: root, env: ENV });

    expect(diff.stderr).not.toContain('apps block');
  });

  test('a block in the config file itself is still found and rewritten there', () => {
    const root = monorepo();
    const block = readFileSync(join(root, PROJECT), 'utf8');
    const start = block.indexOf('// vulcan:apps:start');
    const end = block.indexOf('// vulcan:apps:end') + '// vulcan:apps:end'.length;
    const moved = block.slice(start, end).replace('export const apps', 'const apps');

    writeFileSync(
      join(root, PROJECT),
      `${block.slice(0, start)}${block.slice(end)}`
        .replace('apps.layout', "{ backend: 'services' }")
        .replace('apps.packages', '[]')
        .replace('apps.presets', '[]'),
    );
    writeFileSync(
      join(root, '.configs/vulcan/knowledge.mts'),
      "import type { VulcanConfig } from '@venizia/vulcan';\n\nexport const knowledge = {} satisfies VulcanConfig.KnowledgeType;\n",
    );
    writeFileSync(join(root, CONFIG), `${readFileSync(join(root, CONFIG), 'utf8')}\n${moved}\n`);

    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(readFileSync(join(root, CONFIG), 'utf8')).toContain('"dir": "worker"');
  });

  test('a project module that is a link out of .configs/ is not read: the block is refused as missing', () => {
    const root = monorepo();
    const outside = join(root, 'elsewhere.mts');

    writeFileSync(outside, readFileSync(join(root, PROJECT), 'utf8'));
    rmSync(join(root, PROJECT));
    mkdirSync(join(root, '.configs/vulcan'), { recursive: true });
    symlinkSync(outside, join(root, PROJECT));

    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('.configs/vulcan/project.mts is outside .configs');
    expect(readFileSync(outside, 'utf8')).not.toContain('"dir": "worker"');
  });

  test('config codemod --split moves the block to project.mts: the config resolves the same, and package add --lib works right after', async () => {
    const root = monorepo({ backend: WITH_LIB });
    const project = readFileSync(join(root, PROJECT), 'utf8');
    const start = project.indexOf('// vulcan:apps:start');
    const end = project.indexOf('// vulcan:apps:end') + '// vulcan:apps:end'.length;
    const block = project.slice(start, end).replace('export const apps', 'const apps');

    rmSync(join(root, '.configs/vulcan'), { recursive: true });
    writeFileSync(
      join(root, CONFIG),
      [
        "import type { VulcanConfig } from '@venizia/vulcan';",
        '',
        block,
        '',
        '// The project.',
        'export default {',
        "  name: 'p',",
        "  project: { key: 'TEST' },",
        '  layout: apps.layout,',
        '  packages: apps.packages,',
        '  presets: apps.presets,',
        '  atlas: { sources: apps.sources },',
        "  rules: { 'V-W02-001': 'on-user-word' },",
        '} satisfies VulcanConfig;',
        '',
      ].join('\n'),
    );

    const before = await ConfigLoader.load({ root, isLenient: true });
    const result = runCli({
      args: ['config', 'codemod', 'config-groups', '.', '--split', '--write'],
      cwd: root,
      env: ENV,
    });

    expect(result.code, result.stderr).toBe(0);
    expect(readFileSync(join(root, PROJECT), 'utf8')).toContain('export const apps = ');
    expect(readFileSync(join(root, CONFIG), 'utf8')).not.toContain('vulcan:apps:start');
    expect(readFileSync(join(root, '.configs/vulcan/knowledge.mts'), 'utf8')).toContain(
      "import { apps } from './project.mts';",
    );
    expect(readFileSync(join(root, CONFIG), 'utf8')).toContain('// The project.');

    // A new process reads the files now on disk (this one has the flat module cached): the same resolved config as before.
    const effective = runCli({ args: ['config', 'effective'], cwd: root, env: ENV });

    if (!before.ok) {
      throw new Error(before.error);
    }

    expect(effective.code, effective.stderr).toBe(0);
    expect(JSON.parse(effective.stdout).config).toEqual(
      JSON.parse(JSON.stringify(ConfigGroups.toGrouped({ flat: before.config }))),
    );

    const config = readFileSync(join(root, CONFIG), 'utf8');
    const lib = runCli({
      args: ['package', 'add', '--preset', WITH_LIB, '--lib', 'billing', '--dir', 'libs'],
      cwd: root,
      env: ENV,
    });

    expect(lib.code, lib.stderr).toBe(0);
    expect(readFileSync(join(root, PROJECT), 'utf8')).toContain('"dir": "billing"');
    expect(readFileSync(join(root, CONFIG), 'utf8')).toBe(config);
  });

  test('a .configs that is a link out of the project is not read, and the refusal says so', () => {
    const root = monorepo();
    const real = join(root, 'elsewhere-configs');

    renameSync(join(root, '.configs'), real);
    symlinkSync(real, join(root, '.configs'));

    const result = runCli({
      args: ['package', 'add', '--preset', BACKEND, '--app', 'worker'],
      cwd: root,
      env: ENV,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is outside .configs');
  });
});
