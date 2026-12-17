import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { RuleEditKind } from '../../rules/edit-kind.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const root = createProject({
  files: {
    'web/package.json': JSON.stringify({ dependencies: { react: '1' } }),
    'web/src/App.tsx': '',
    'web/src/util.ts': '',
    'plain/package.json': JSON.stringify({ name: 'plain' }),
    'plain/src/util.ts': '',
  },
});

describe('RuleEditKind.of: the kind of a file, by its path alone', () => {
  const kinds: [string, string | undefined][] = [
    ['src/a.test.ts', 'test'],
    ['src/__tests__/x.ts', 'test'],
    ['src/a.spec.tsx', 'test'],
    ['db/migrations/001.ts', 'migration'],
    ['db/migrations/app/lib/x.ts', 'migration'],
    ['vite.config.ts', 'config'],
    ['.configs/lints/eslint.config.mjs', 'config'],
    ['src/App.tsx', 'react'],
    ['src/user/user.service.ts', 'server'],
    ['src\\a.ts', 'server'],
    ['README.md', undefined],
    ['package.json', undefined],
    ['docs/x.md', undefined],
    ['src/data.json', undefined],
    ['scripts/build.ts', undefined],
    ['src/a.d.ts', undefined],
    ['__tests__/fixtures/data.json', undefined],
    ['db/migrations/meta/_journal.json', undefined],
    ['.configs/notes.md', undefined],
    ['node_modules/x/src/a.js', undefined],
    ['dist/index.js', undefined],
    ['build/x/src/a.ts', undefined],
  ];

  test.each(kinds)('%s is %s (relative to the root)', (path, kind) => {
    expect(RuleEditKind.of({ root, path })?.kind).toBe(kind);
  });

  test.each(kinds)('%s is %s (absolute path)', (path, kind) => {
    expect(RuleEditKind.of({ root, path: join(root, path) })?.kind).toBe(kind);
  });

  test('a file outside the root is undefined', () => {
    expect(RuleEditKind.of({ root, path: '/home/u/other/src/a.ts' })).toBeUndefined();
  });

  test('a test file under src is a test, not server code', () => {
    expect(RuleEditKind.of({ root, path: join(root, 'src/a.test.ts') })).toEqual({
      kind: 'test',
      query: 'write tests',
    });
  });

  test('a Windows path is read with its forward slashes', () => {
    expect(RuleEditKind.of({ root, path: 'src\\user\\user.service.ts' })).toEqual({
      kind: 'server',
      query: 'service class code',
    });
  });
});

describe('RuleEditKind.of: React packages', () => {
  test('server code in a package that depends on react is undefined', () => {
    expect(RuleEditKind.of({ root, path: join(root, 'web/src/util.ts') })).toBeUndefined();
  });

  test('a React component in that package is react', () => {
    expect(RuleEditKind.of({ root, path: join(root, 'web/src/App.tsx') })?.kind).toBe('react');
  });

  test('server code in a package without react is server', () => {
    expect(RuleEditKind.of({ root, path: 'plain/src/util.ts' })?.kind).toBe('server');
  });
});
