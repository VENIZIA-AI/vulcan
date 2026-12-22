import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IReadmeSpec } from '../draw.ts';
import { ReadmePicture, ReadmePictures } from '../draw.ts';

const ROOT = join(import.meta.dir, '..', '..', '..');
const SPEC: IReadmeSpec = JSON.parse(readFileSync(join(ROOT, 'docs/wiki/readme.json'), 'utf8'));

describe('the pictures of the READMEs', () => {
  test('a line of the sample is escaped, and its marks become elements', () => {
    expect(ReadmePicture.lineOf({ line: '{{k:return}} a<b> && {{s:"x"}}' })).toBe(
      '<i class="k">return</i> a&lt;b&gt; &amp;&amp; <i class="s">"x"</i>',
    );
  });

  test('--only takes one picture, and an unknown name lists the ones there are', () => {
    const picked = ReadmePictures.pick({ spec: SPEC, only: 'vulcan-okf' });

    expect(picked).toHaveLength(1);
    expect(() => {
      return ReadmePictures.pick({ spec: SPEC, only: 'nope' });
    }).toThrow('one of: vulcan, vulcan-cli');
  });

  test('every picture of the spec is drawn', () => {
    const names = Object.keys(SPEC.pictures);

    for (const name of names) {
      expect(existsSync(join(ROOT, SPEC.output, `${name}.webp`)), name).toBe(true);
    }
  });
});
