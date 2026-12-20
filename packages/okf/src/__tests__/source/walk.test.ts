import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { SourceScanner } from '../../source/index.ts';

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const makeRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'okf-walk-'));

  roots.push(root);

  return root;
};

test('the source walk skips __tests__: a test fixture is never counted as source', () => {
  const root = makeRoot();

  mkdirSync(join(root, 'src', '__tests__'), { recursive: true });
  writeFileSync(join(root, 'src', 'service.ts'), 'export class RealService {}\n');
  writeFileSync(join(root, 'src', '__tests__', 'fake.ts'), 'export class FakeService {}\n');

  expect(
    SourceScanner.walkFiles({ dir: root }).map((file) => {
      return relative(root, file);
    }),
  ).toEqual([join('src', 'service.ts')]);
});

test('the walk is sorted, so generated output never depends on the file system order', () => {
  const root = makeRoot();

  for (const name of ['zeta.ts', 'alpha.ts', 'mid.ts', 'beta.ts']) {
    writeFileSync(join(root, name), '\n');
  }

  mkdirSync(join(root, 'nested'));
  writeFileSync(join(root, 'nested', 'a.ts'), '\n');

  expect(
    SourceScanner.walkFiles({ dir: root }).map((file) => {
      return relative(root, file);
    }),
  ).toEqual(['alpha.ts', 'beta.ts', 'mid.ts', join('nested', 'a.ts'), 'zeta.ts']);
});

test('a __tests__ folder is not a subsystem, and a source folder that sits under one still counts its files', () => {
  const root = join(makeRoot(), '__tests__', 'app');

  mkdirSync(join(root, 'src', '__tests__'), { recursive: true });
  mkdirSync(join(root, 'src', 'core'), { recursive: true });
  writeFileSync(join(root, 'src', 'core', 'service.ts'), 'export class RealService {}\n');
  writeFileSync(join(root, 'src', '__tests__', 'fake.ts'), 'export class FakeService {}\n');

  expect(SourceScanner.listDirs({ dir: join(root, 'src') })).toEqual(['core']);
  expect(SourceScanner.sourceFiles({ dir: join(root, 'src') })).toHaveLength(1);
});
