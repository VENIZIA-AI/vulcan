import { Glob } from 'bun';
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..', '..');
const FRAMEWORK = '@venizia/ignis-helpers';
// An import, not a mention: atlas's symbol fixtures name IGNIS packages as data.
const IMPORT = /(?:from\s+|require\(|import\()['"]@venizia\/ignis-helpers/;

// VULCAN is tooling for every project; depending on one project's framework pins every consumer to
// that framework's release, and installs a second copy next to IGNIS's own. The board is the one exception: it is built
// on the framework (the owner's decision of 2026-12-08) and is a package of its own that a project adds by choice.
test('no VULCAN source file outside the board imports the IGNIS framework', () => {
  const files = [
    ...new Glob('packages/*/{src,base,scripts}/**/*.ts').scanSync({ cwd: ROOT }),
    ...new Glob('scripts/**/*.ts').scanSync({ cwd: ROOT }),
  ].filter((file) => !file.includes('/node_modules/') && !file.startsWith('packages/board/'));

  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => IMPORT.test(readFileSync(join(ROOT, file), 'utf8')))).toEqual([]);
});

test('no VULCAN package but the board declares the IGNIS framework; the root names it only in its catalog', () => {
  const root: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const rootFields = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ].flatMap((field) => Object.keys(Object(Reflect.get(Object(root), field) ?? {})));

  expect(rootFields).not.toContain(FRAMEWORK);

  const manifests = [
    'packages/cli/package.json',
    'packages/okf/package.json',
    'packages/atlas/package.json',
  ];

  expect(
    manifests.filter((file) => readFileSync(join(ROOT, file), 'utf8').includes(FRAMEWORK)),
  ).toEqual([]);
});

test('the board ships the IGNIS it runs on as ranges, so a project on a newer one keeps one copy', () => {
  const root: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const board: unknown = JSON.parse(
    readFileSync(join(ROOT, 'packages/board/package.json'), 'utf8'),
  );
  const catalog = Object(Reflect.get(Object(Reflect.get(Object(root), 'workspaces')), 'catalog'));
  const framework = Object.keys(Object(Reflect.get(Object(board), 'dependencies'))).filter(
    (name) => name === 'hono' || name.startsWith('@venizia/ignis'),
  );

  expect(framework.length).toBeGreaterThan(0);
  expect(framework.filter((name) => !String(Reflect.get(catalog, name)).startsWith('^'))).toEqual(
    [],
  );
});
