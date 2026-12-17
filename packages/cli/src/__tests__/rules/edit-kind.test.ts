import { describe, expect, test } from 'bun:test';
import { RuleEditKind } from '../../rules/edit-kind.ts';

describe('RuleEditKind.of: the kind of a file, by its path alone', () => {
  const kinds: [string, string | undefined][] = [
    ['src/a.test.ts', 'test'],
    ['src/__tests__/x.ts', 'test'],
    ['src/a.spec.tsx', 'test'],
    ['db/migrations/001.ts', 'migration'],
    ['vite.config.ts', 'config'],
    ['.configs/lints/eslint.config.mjs', 'config'],
    ['src/App.tsx', 'react'],
    ['src/user/user.service.ts', 'server'],
    ['src\\a.ts', 'server'],
    ['README.md', undefined],
    ['package.json', undefined],
    ['docs/x.md', undefined],
    ['src/data.json', undefined],
  ];

  test.each(kinds)('%s is %s', (path, kind) => {
    expect(RuleEditKind.of({ path })?.kind).toBe(kind);
  });

  test('a test file under src is a test, not server code', () => {
    expect(RuleEditKind.of({ path: 'src/a.test.ts' })).toEqual({
      kind: 'test',
      query: 'write tests',
    });
  });

  test('a Windows path is read with its forward slashes', () => {
    expect(RuleEditKind.of({ path: 'src\\user\\user.service.ts' })).toEqual({
      kind: 'server',
      query: 'service class code',
    });
  });
});
