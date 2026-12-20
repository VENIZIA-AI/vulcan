import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..', '..');
const PACKAGES = ['okf', 'atlas', 'cli', 'board'];

/** What the root of every package holds, and nothing else; the documented differences are below. No `bunfig.toml`: the test preloads are in each package's `test` script. */
const COMMON = [
  '.configs',
  'LICENSE.md',
  'Makefile',
  'README.md',
  'package.json',
  'src',
  'tsconfig.json',
];
/** cli ships `base/` (the rules, skills, hooks and templates every project inherits), board its page, one file at its root; okf and atlas have none. */
const EXTRA: Record<string, string[]> = { cli: ['base'], board: ['board.html'] };
/** What `files` ships besides README.md and LICENSE.md: atlas and board build a `dist`, okf and cli ship `src`. */
const PAYLOAD: Record<string, string[]> = {
  okf: ['src'],
  atlas: ['dist'],
  cli: ['src', 'base'],
  board: ['dist', 'board.html'],
};
/** What a package keeps out of its payload: none today. */
const LEFT_OUT: Record<string, string[]> = {
  okf: [],
  atlas: [],
  cli: [],
  board: [],
};
/** The folders under `.configs/`: atlas also builds, so it also has `builders/`; every package keeps its `bun lint` settings in `linters/`. */
const CONFIG_FOLDERS: Record<string, string[]> = {
  okf: ['linters'],
  atlas: ['builders', 'linters'],
  cli: ['linters'],
  board: ['linters'],
};

const tracked = (opts: { name: string }): string[] => {
  const result = Bun.spawnSync(['git', 'ls-files', '--', `packages/${opts.name}`], {
    cwd: ROOT,
    stdout: 'pipe',
  });

  return result.stdout
    .toString()
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.slice(`packages/${opts.name}/`.length));
};

const manifestOf = (opts: { name: string }) =>
  JSON.parse(readFileSync(join(ROOT, 'packages', opts.name, 'package.json'), 'utf8'));

describe.each(PACKAGES)('the layout of packages/%s', (name) => {
  test('its root holds the common entries plus the documented extras, and nothing else', () => {
    const entries = [...new Set(tracked({ name }).map((path) => path.split('/')[0]))].sort();

    expect(entries).toEqual([...COMMON, ...(EXTRA[name] ?? [])].sort());
  });

  test('no env file and no scripts folder is committed: the test env lives in make, the scripts at the root', () => {
    const paths = tracked({ name });

    expect(paths.filter((path) => path.split('/').some((part) => part.startsWith('.env')))).toEqual(
      [],
    );
    expect(paths.filter((path) => path.startsWith('scripts/'))).toEqual([]);
    expect(paths.filter((path) => path.endsWith('bunfig.toml'))).toEqual([]);
  });

  test('the test script carries the preload that keeps a run out of the system temp', () => {
    expect(manifestOf({ name }).scripts.test).toContain(
      '--preload @venizia/dev-configs/testing/tmpdir-preload',
    );
  });

  test('.configs holds the same folders as the other packages', () => {
    const folders = [
      ...new Set(
        tracked({ name })
          .filter((path) => path.startsWith('.configs/'))
          .map((path) => path.split('/')[1]),
      ),
    ].sort();

    expect(folders).toEqual(CONFIG_FOLDERS[name]);
  });

  test('files is README.md, LICENSE.md, the payload, what the package leaves out, then the same two exclusions', () => {
    expect(manifestOf({ name }).files).toEqual([
      'README.md',
      'LICENSE.md',
      ...PAYLOAD[name],
      ...LEFT_OUT[name],
      '!**/__tests__',
      '!**/*.tsbuildinfo',
    ]);
  });

  test('every file the tarball lists is committed: a license is never missing', () => {
    for (const entry of ['README.md', 'LICENSE.md']) {
      expect(existsSync(join(ROOT, 'packages', name, entry))).toBe(true);
    }
  });

  test('scripts: force-update, lint, lint:fix and test, plus prepublishOnly where a dist is built', () => {
    const keys = Object.keys(manifestOf({ name }).scripts).sort();

    expect(keys).toEqual(
      name === 'atlas' || name === 'board'
        ? ['force-update', 'lint', 'lint:fix', 'prepublishOnly', 'test']
        : ['force-update', 'lint', 'lint:fix', 'test'],
    );
    expect(manifestOf({ name }).scripts.lint).toBe(
      'bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0',
    );
    expect(manifestOf({ name }).scripts['lint:fix']).toBe(
      'bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off',
    );
    expect(manifestOf({ name }).scripts.test).toStartWith('bun test --preload ');
    expect(manifestOf({ name }).scripts['force-update']).toBe(
      'sh ../../scripts/build/force-update.sh',
    );
  });
});

describe('the repository', () => {
  test('no bunfig.toml is tracked anywhere: the test preloads are in the test scripts, the format is in fmt.toml', () => {
    const result = Bun.spawnSync(['git', 'ls-files', '--', '*bunfig.toml'], {
      cwd: ROOT,
      stdout: 'pipe',
    });

    expect(result.stdout.toString().trim()).toBe('');
  });

  test('fmt.toml holds the format settings and sorts the imports', () => {
    const text = readFileSync(join(ROOT, '.configs', 'formatters', 'fmt.toml'), 'utf8');

    expect(text).toContain(
      '[fmt]\nprintWidth = 100\nsingleQuote = true\narrowParens = "always"\nflavor = "oxfmt"\n',
    );
    expect(text).toContain(
      '[fmt.sortImports]\nnewlinesBetween = false\ngroups = [\n  "react",\n  [\n    "subpath",\n    "internal",\n  ],\n  [\n    "builtin",\n    "external",\n  ],\n  [\n    "parent",\n    "sibling",\n    "index",\n  ],\n  "unknown",\n]\n\n[[fmt.sortImports.customGroups]]\ngroupName = "react"\nelementNamePattern = ["react", "react-dom", "react-dom/**", "react/**"]\n',
    );
  });
});

describe('the test environment', () => {
  test('lives in make/test.mk, not in a committed file', () => {
    const text = readFileSync(join(ROOT, 'make', 'test.mk'), 'utf8');

    expect(text).toContain('TEST_ENV');
    expect(text).toContain('APP_ENV_LOGGER_LEVEL');
    expect(text).toContain('IGNIS_ROOT');
    expect(text).not.toContain('--env-file');
  });
});
