import type { IOfficialPreset } from '@venizia/vulcan-atlas';
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppScaffold } from '../../create/add-app.ts';
import { AppsBlock } from '../../create/workspace-docs.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const FIXTURES = join(import.meta.dir, '..', 'fixtures');

const WITH_SHARED = `file:${join(FIXTURES, 'preset-with-shared')}`;

const WITH_LIB = `file:${join(FIXTURES, 'preset-with-lib')}`;

const FRONTEND = `file:${join(FIXTURES, 'preset-frontend')}`;

const ENV = { VULCAN_NO_INSTALL: '1' };

const initFrom = (opts: { preset: string; args: string[] }): string => {
  const parent = createProject({ files: {} });
  const result = runCli({
    args: [
      'project',
      'init',
      '--preset',
      opts.preset,
      '--project',
      'p',
      '--key',
      'TEST',
      ...opts.args,
    ],
    cwd: parent,
    env: ENV,
  });

  expect(result.code, result.stderr).toBe(0);

  return join(parent, 'p');
};

/** A monorepo made from the preset that has app, lib and shared kinds, with a shared folder `libs`. */
const monorepo = (): string => {
  return initFrom({
    preset: WITH_SHARED,
    args: ['--backend-dir', 'services', '--app', 'core-api', '--shared-dir', 'libs'],
  });
};

const add = (opts: { root: string; preset?: string; args: string[] }) => {
  return runCli({
    args: ['package', 'add', '--preset', opts.preset ?? WITH_SHARED, ...opts.args],
    cwd: opts.root,
    env: ENV,
  });
};

const blockOf = (opts: { root: string }) => {
  const parsed = AppsBlock.parse({
    source: readFileSync(join(opts.root, '.configs/vulcan/project.mts'), 'utf8'),
  });

  if (!parsed.ok) {
    throw new Error(`the apps block is ${parsed.reason}`);
  }

  return parsed.block;
};

const readJSON = (opts: { root: string; path: string }) => {
  return JSON.parse(readFileSync(join(opts.root, opts.path), 'utf8'));
};

describe('vulcan package add --shared', () => {
  test('makes the package in the shared folder from the shared kind, with its own tokens', () => {
    const root = monorepo();
    const result = add({ root, args: ['--shared', 'common'] });

    expect(result.code, result.stderr).toBe(0);
    expect(readFileSync(join(root, 'libs/common/src/index.ts'), 'utf8')).toBe(
      "export const name = 'common';\nexport const shared = 'common';\nexport const project = 'p';\n",
    );
    expect(readFileSync(join(root, 'libs/common/README.md'), 'utf8')).toBe('# common (shared)\n');
    expect(readJSON({ root, path: 'libs/common/package.json' })).toMatchObject({
      name: 'common',
      dependencies: { zod: 'catalog:' },
      devDependencies: { typescript: 'catalog:' },
    });
    expect(readFileSync(join(root, '.agents/knowledge/packages/common.md'), 'utf8')).toContain(
      'shared kind',
    );
  });

  test('the config entry says it came from the shared kind, a lib entry says nothing, and the record keeps both summaries', () => {
    const root = monorepo();

    add({ root, args: ['--shared', 'common'] });
    add({ root, args: ['--lib', 'billing'] });

    const block = blockOf({ root });

    const entry = (opts: { dir: string }) => {
      return block.packages.find((item) => {
        return item.dir === opts.dir;
      });
    };

    expect(entry({ dir: 'common' })).toMatchObject({ type: 'lib', presetType: 'shared' });
    expect(entry({ dir: 'billing' })).toMatchObject({ type: 'lib' });
    expect(entry({ dir: 'billing' })?.presetType).toBeUndefined();
    expect(block.presets?.[0]).toMatchObject({
      side: 'backend',
      lib: 'A fixture library.',
      shared: 'A fixture side-neutral package.',
    });
  });

  test('an app added after a shared package keeps the shared record and the presetType of that package', () => {
    const root = monorepo();

    expect(add({ root, args: ['--shared', 'common'] }).code).toBe(0);

    const result = add({ root, args: ['--app', 'second-api'] });

    expect(result.code, result.stderr).toBe(0);

    const block = blockOf({ root });

    expect(block.presets?.[0]?.shared).toBe('A fixture side-neutral package.');
    expect(
      block.packages.find((item) => {
        return item.dir === 'common';
      }),
    ).toMatchObject({
      type: 'lib',
      presetType: 'shared',
    });
    expect(
      block.packages.map((item) => {
        return item.dir;
      }),
    ).toContain('second-api');
  });

  test('the kinds cannot be combined, and a name is needed', () => {
    const root = monorepo();

    expect(add({ root, args: ['--shared', 'a', '--lib', 'b'] }).stderr).toContain(
      '--app, --lib and --shared cannot be used together',
    );
    expect(add({ root, args: ['--shared'] }).stderr).toContain('--shared needs a name');
  });

  test('without a kind and without a terminal it prints the command of each kind, shared included', () => {
    const result = add({ root: monorepo(), args: [] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`vulcan package add --preset ${WITH_SHARED} --shared <name>`);
  });
});

describe('vulcan package add --shared with a preset that has no shared kind', () => {
  test('refuses, writes nothing, says what the preset makes, and says no known preset has the kind', () => {
    const root = initFrom({
      preset: WITH_LIB,
      args: ['--backend-dir', 'services', '--app', 'core-api', '--shared-dir', 'libs'],
    });
    const before = readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8');
    const result = add({ root, preset: WITH_LIB, args: ['--shared', 'x'] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('has no shared kind (it makes: app and lib)');
    expect(result.stderr).toContain(
      'no preset known to this project or to the official list has one',
    );
    expect(existsSync(join(root, 'libs/x'))).toBe(false);
    expect(readFileSync(join(root, '.configs/vulcan/project.mts'), 'utf8')).toBe(before);
  });

  test('names the recorded preset that has a shared kind, with the exact command', () => {
    const root = monorepo();
    const result = add({ root, preset: WITH_LIB, args: ['--shared', 'x'] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('has no shared kind');
    expect(result.stderr).toMatch(
      /a preset with one: run bun node_modules\/\.bin\/vulcan package add --preset file:\S+ --shared x/,
    );
    expect(existsSync(join(root, 'libs/x'))).toBe(false);
  });
});

describe('vulcan package add --shared names the official presets that have a shared kind', () => {
  const OFFICIAL: IOfficialPreset[] = [
    {
      id: 'forge',
      side: 'backend',
      summary: 'Forge app.',
      lib: 'Forge library.',
      shared: 'Forge side-neutral package.',
    },
    { id: 'plain', side: 'frontend', summary: 'Plain app.', lib: 'Plain library.' },
  ];

  /** `add` in this process, so a test can hand it an official list; the refusal is read from stderr. */
  const refuse = async (opts: { root: string; official: IOfficialPreset[] }) => {
    const written: string[] = [];
    const stderr = spyOn(process.stderr, 'write').mockImplementation(
      (chunk: string | Uint8Array) => {
        written.push(String(chunk));

        return true;
      },
    );

    try {
      const code = await AppScaffold.add({
        cwd: opts.root,
        args: ['--preset', WITH_LIB, '--shared', 'x'],
        official: opts.official,
      });

      return { code, stderr: written.join('') };
    } finally {
      stderr.mockRestore();
    }
  };

  const libProject = (): string => {
    return initFrom({
      preset: WITH_LIB,
      args: ['--backend-dir', 'services', '--app', 'core-api', '--shared-dir', 'libs'],
    });
  };

  test('an official preset with a shared kind is named with its command; one without is not', async () => {
    const result = await refuse({ root: libProject(), official: OFFICIAL });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'a preset with one: run bun node_modules/.bin/vulcan package add --preset forge --shared x\n',
    );
    expect(result.stderr).not.toContain('plain');
    expect(result.stderr).not.toContain('no preset known');
  });

  test('it is listed once when the project recorded the same package with a shared kind', async () => {
    const root = libProject();
    const config = join(root, '.configs/vulcan/project.mts');
    const records = JSON.stringify(
      [{ spec: '@venizia/forge@1.2.3', side: 'backend', summary: 's', shared: 'Mine.' }],
      null,
      2,
    ).replaceAll('\n', '\n  ');

    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace(
        /"presets": \[[\s\S]*?\n {2}\],/,
        `"presets": ${records},`,
      ),
    );

    const result = await refuse({ root, official: OFFICIAL });

    expect(result.stderr).toContain(
      'a preset with one: run bun node_modules/.bin/vulcan package add --preset @venizia/forge@1.2.3 --shared x\n',
    );
    expect(result.stderr).not.toContain('--preset forge ');
  });
});

describe('vulcan package add --shared in a project that has only a frontend app', () => {
  test('works with no backend app, no backend folder and no preset package among the dependencies', () => {
    const root = initFrom({
      preset: FRONTEND,
      args: ['--frontend-dir', 'web', '--app', 'admin', '--no-api', '--shared-dir', 'libs'],
    });
    const result = add({ root, args: ['--shared', 'common'] });

    expect(result.code, result.stderr).toBe(0);

    const rootPackage = readFileSync(join(root, 'package.json'), 'utf8');
    const created = readFileSync(join(root, 'libs/common/package.json'), 'utf8');

    expect(rootPackage).not.toContain('@fixture/withshared');
    expect(created).not.toContain('@fixture/withshared');
    expect(blockOf({ root }).layout.backend).toBeUndefined();
    expect(
      blockOf({ root }).presets?.find((item) => {
        return item.spec.includes('preset-with-shared');
      }),
    ).toMatchObject({
      side: 'backend',
      shared: 'A fixture side-neutral package.',
    });
    expect(existsSync(join(root, 'libs/common/src/index.ts'))).toBe(true);
  });
});

describe('the shared folder belongs to the project, whichever preset made the package', () => {
  test('a lib and a shared package land in the same folder, and the layout lists it once', () => {
    const root = monorepo();

    add({ root, args: ['--lib', 'billing'] });
    add({ root, args: ['--shared', 'common'] });

    expect(existsSync(join(root, 'libs/billing/package.json'))).toBe(true);
    expect(existsSync(join(root, 'libs/common/package.json'))).toBe(true);
    expect(blockOf({ root }).layout.shared).toBe('libs');
  });

  test('with two shared folders both kinds ask for --dir, and both take it', () => {
    const root = monorepo();

    expect(add({ root, args: ['--lib', 'billing', '--dir', 'more'] }).code).toBe(0);
    expect(add({ root, args: ['--lib', 'second'] }).stderr).toContain('--dir');
    expect(add({ root, args: ['--shared', 'common'] }).stderr).toContain('--dir');
    expect(add({ root, args: ['--shared', 'common', '--dir', 'more'] }).code).toBe(0);
    expect(existsSync(join(root, 'more/common/package.json'))).toBe(true);
  });
});
