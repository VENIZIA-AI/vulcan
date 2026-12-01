import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { RepoTmp } from '@venizia/dev-configs/testing';
import { PackedTarball } from '../packed-tarball.ts';

const TEST_TMP = RepoTmp.apply({ root: RepoTmp.findRoot({ start: import.meta.dir }) });
const PREFIX = 'vulcan-packed-tarball-';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots.splice(0)) {
    if (!root.startsWith(`${TEST_TMP}${sep}${PREFIX}`)) {
      throw new Error(`not a folder of this test: ${root}`);
    }

    rmSync(root, { recursive: true, force: true });
  }
});

/** A folder of this test holding an empty file for each name. */
const folder = (names: string[]): string => {
  const root = mkdtempSync(join(TEST_TMP, PREFIX));

  roots.push(root);

  for (const name of names) {
    writeFileSync(join(root, name), '');
  }

  return root;
};

describe('the two pack smokes', () => {
  for (const script of ['pack-smoke-atlas.ts', 'pack-smoke-cli.ts']) {
    test(`${script} takes the tarball from the pack output, never from the folder`, () => {
      const source = readFileSync(join(import.meta.dir, '..', script), 'utf8');

      expect(source).toContain('PackedTarball.of({');
      expect(source).not.toContain("endsWith('.tgz')");
    });
  }
});

describe('PackedTarball.of: the tarball the pack names, never one picked by name order', () => {
  test('an older tarball that sorts after the new one is not picked', () => {
    const directory = folder(['demo-0.5.0-15.tgz', 'demo-0.5.0-9.tgz']);

    expect(PackedTarball.of({ directory, output: 'demo-0.5.0-15.tgz\n' })).toBe(
      join(directory, 'demo-0.5.0-15.tgz'),
    );
  });

  test('lines before the name and blank lines after it are passed over', () => {
    const directory = folder(['demo-1.0.0.tgz']);

    expect(PackedTarball.of({ directory, output: 'a notice\n\ndemo-1.0.0.tgz\n\n' })).toBe(
      join(directory, 'demo-1.0.0.tgz'),
    );
  });

  test('an absolute path in the output is taken as it is', () => {
    const directory = folder(['demo-1.0.0.tgz']);
    const path = join(directory, 'demo-1.0.0.tgz');

    expect(PackedTarball.of({ directory, output: `${path}\n` })).toBe(path);
  });

  test('output that names no tarball gives nothing, even with tarballs in the folder', () => {
    const directory = folder(['demo-0.9.0.tgz']);

    expect(PackedTarball.of({ directory, output: '' })).toBeUndefined();
    expect(PackedTarball.of({ directory, output: 'done\n' })).toBeUndefined();
  });

  test('a file outside the folder is not accepted, by a relative or an absolute name', () => {
    const outer = folder(['outside-1.0.0.tgz']);
    const directory = join(outer, 'package');

    mkdirSync(join(directory, 'inner'), { recursive: true });
    writeFileSync(join(directory, 'inner', 'deeper-1.0.0.tgz'), '');

    for (const output of [
      '../outside-1.0.0.tgz',
      join(outer, 'outside-1.0.0.tgz'),
      'inner/deeper-1.0.0.tgz',
    ]) {
      expect(PackedTarball.of({ directory, output: `${output}\n` })).toBeUndefined();
    }
  });

  test('a name with no file behind it gives nothing', () => {
    const directory = folder(['demo-0.9.0.tgz']);

    expect(PackedTarball.of({ directory, output: 'demo-1.0.0.tgz\n' })).toBeUndefined();
  });
});
