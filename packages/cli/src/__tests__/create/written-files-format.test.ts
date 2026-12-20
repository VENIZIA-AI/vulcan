import { afterAll, describe, expect, test } from 'bun:test';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkFiles, FORMATTED_GLOB } from '../helpers/format.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const ENV = { VULCAN_NO_INSTALL: '1' };

/** The knowledge pages init and package add write: the Markdown the lint scope leaves out. */
const KNOWLEDGE_GLOB = '.agents/knowledge/**/*.md';

const FIXTURE = join(import.meta.dir, '..', 'fixtures', 'preset-with-lib');

/** A copy of the preset fixture whose lib and shared presets carry every package field a preset may pass through. */
const presetWithEveryField = (): string => {
  const copy = createProject({ files: {} });

  cpSync(FIXTURE, copy, { recursive: true });

  const libFile = join(copy, 'vulcan-preset', 'lib.json');
  const lib = JSON.parse(readFileSync(libFile, 'utf8'));
  const full = {
    ...lib,
    packageFields: {
      type: 'module',
      sideEffects: false,
      browser: { fs: false },
      engines: { bun: '>=1.5' },
    },
    exports: { '.': './src/index.ts', './util': './src/util.ts' },
  };

  writeFileSync(libFile, JSON.stringify(full, null, 2));
  writeFileSync(join(copy, 'vulcan-preset', 'shared.json'), JSON.stringify(full, null, 2));

  const manifestFile = join(copy, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));

  manifest.vulcan.presets.shared = './vulcan-preset/shared.json';
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  return copy;
};

describe('what init and package add write', () => {
  test('is formatted the way bun fmt writes it, with the format settings init wrote', () => {
    const preset = `file:${presetWithEveryField()}`;
    // A [fmt] without a flavor in the folder above stands for Bun's own rules: bun fmt inherits it, and without the project's fmt.toml it formats a library the other way round.
    const parent = createProject({ files: { 'bunfig.toml': '[fmt]\nprintWidth = 100\n' } });

    const run = (args: string[], cwd: string) => {
      return runCli({ args, cwd, env: ENV });
    };

    run(
      [
        'project',
        'init',
        '--preset',
        preset,
        '--project',
        'p',
        '--key',
        'TEST',
        '--backend-dir',
        'services',
        '--app',
        'core-api',
        '--shared-dir',
        'libs',
      ],
      parent,
    );

    const root = join(parent, 'p');

    run(['package', 'add', '--preset', preset, '--lib', 'billing'], root);
    run(['package', 'add', '--preset', preset, '--shared', 'kit'], root);

    const result = checkFiles({ root, glob: FORMATTED_GLOB });

    expect(result.code, result.output).toBe(0);
  });

  test('writes the knowledge pages the way bun fmt writes Markdown, and sync leaves them as they are', () => {
    const preset = `file:${presetWithEveryField()}`;
    const parent = createProject({ files: { 'bunfig.toml': '[fmt]\nprintWidth = 100\n' } });

    const run = (args: string[], cwd: string) => {
      return runCli({ args, cwd, env: ENV });
    };

    run(
      [
        'project',
        'init',
        '--preset',
        preset,
        '--project',
        'p',
        '--key',
        'TEST',
        '--backend-dir',
        'services',
        '--app',
        'core-api',
        '--shared-dir',
        'libs',
      ],
      parent,
    );

    const root = join(parent, 'p');

    run(['package', 'add', '--preset', preset, '--lib', 'billing'], root);

    const written = checkFiles({ root, glob: KNOWLEDGE_GLOB });

    expect(written.code, written.output).toBe(0);

    const synced = run(['project', 'sync', '--agents', 'claude'], root);
    const after = checkFiles({ root, glob: KNOWLEDGE_GLOB });

    expect(synced.code, synced.stderr).toBe(0);
    expect(after.code, after.output).toBe(0);
  });
});
