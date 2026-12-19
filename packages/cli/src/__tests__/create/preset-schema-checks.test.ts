import { afterAll, describe, expect, test } from 'bun:test';
import { LibPreset } from '../../create/lib-preset.ts';
import { Preset } from '../../create/preset.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const BROKEN = { checks: ['nope'], imports: { 'src/*': './src/*.js' } };

const CHECK_ISSUE = 'checks.0 "nope" is not a key of scripts';

const IMPORT_ISSUE = 'imports.src/* "src/*" is not a subpath import: a key starts with #';

const locate = (opts: { app: object; lib: object }) => {
  const source = createProject({
    files: {
      'package.json': JSON.stringify({
        name: '@acme/kit',
        version: '1.0.0',
        vulcan: { presets: { app: './preset.json', lib: './lib.json' } },
      }),
      'preset.json': JSON.stringify({
        presetVersion: 1,
        side: 'backend',
        summary: 'x',
        devPort: 3000,
        files: './files',
        ...opts.app,
      }),
      'lib.json': JSON.stringify({ presetVersion: 1, summary: 'x', files: './files', ...opts.lib }),
      'files/.keep': '',
    },
  });

  return Preset.locate({ spec: { range: `file:${source}` }, root: '/unused' });
};

describe('the issues of a preset that breaks both checks and imports', () => {
  test('an app preset names the imports first', () => {
    const result = locate({ app: BROKEN, lib: {} });

    expect(!result.ok && result.error).toBe(
      `@acme/kit@1.0.0: ./preset.json: ${IMPORT_ISSUE}; ${CHECK_ISSUE}`,
    );
  });

  test('a lib preset names the checks first', () => {
    const result = locate({ app: {}, lib: BROKEN });

    if (!result.ok) {
      throw new Error(result.error);
    }

    const read = LibPreset.read({ located: result.located });

    expect(!read.ok && read.error).toBe(
      `@acme/kit@1.0.0: lib preset: ${CHECK_ISSUE}; ${IMPORT_ISSUE}`,
    );
  });
});
