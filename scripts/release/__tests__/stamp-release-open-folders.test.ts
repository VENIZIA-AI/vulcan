import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { MergeBackConstants, ReleaseMergeBack } from '../merge-back.ts';
import { ReleaseStamp, ReleaseStampConstants } from '../stamp-release.ts';

const ROOT = resolve(import.meta.dir, '../../..');
const CHANGELOGS = join(ROOT, 'docs/wiki/content/changelogs');
const DATE = '2026-01-01';
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

class OpenFolders {
  /** Every `log.md` of a version folder under `directory`. */
  static logs(opts: { directory: string }): string[] {
    return readdirSync(opts.directory)
      .filter((name) => ReleaseStampConstants.VERSION.test(name))
      .map((name) => join(opts.directory, name, MergeBackConstants.LOG_FILE))
      .filter((file) => existsSync(file))
      .sort();
  }

  /** What the stamp says about each folder with no `released:` that it cannot write. Nothing is written. */
  static faults(opts: { directory: string }): string[] {
    return OpenFolders.logs(opts).flatMap((file) => {
      const text = readFileSync(file, 'utf8');

      if (ReleaseMergeBack.releasedOf({ text }) !== undefined) {
        return [];
      }

      try {
        ReleaseStamp.stamped({ text, date: DATE, file: relative(opts.directory, file) });

        return [];
      } catch (error) {
        return [error instanceof Error ? error.message : String(error)];
      }
    });
  }
}

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const changelogs = (opts: { folders: Record<string, string> }): string => {
  const root = mkdtempSync(join(tmpdir(), 'stamp-open-'));

  roots.push(root);

  for (const [version, text] of Object.entries(opts.folders)) {
    mkdirSync(join(root, version));
    writeFileSync(join(root, version, 'log.md'), text);
  }

  return root;
};

const RELEASED = '---\nversion: 0.4.8\nreleased: 2026-11-20\n---\nThe line.\n';

describe('the version folders of this repository', () => {
  test('the stamp can write released: into every open one', () => {
    expect(OpenFolders.logs({ directory: CHANGELOGS }).length).toBeGreaterThan(0);
    expect(OpenFolders.faults({ directory: CHANGELOGS })).toEqual([]);
  });
});

describe('the check of the open folders', () => {
  test.each([
    ['LF', '---\nversion: 0.4.9\n---\nThe line.\n'],
    ['CRLF', '---\r\nversion: 0.4.9\r\n---\r\nThe line.\r\n'],
  ])('a good open log passes and is not written: %s', (_name, text) => {
    const directory = changelogs({ folders: { '0.4.8': RELEASED, '0.4.9': text } });

    expect(OpenFolders.faults({ directory })).toEqual([]);
    expect(readFileSync(join(directory, '0.4.9', 'log.md'), 'utf8')).toBe(text);
  });

  test.each([
    ['a space after the closing line', '---\nversion: 0.4.9\n--- \nThe line.\n'],
    ['a tab after the opening line', '---\t\nversion: 0.4.9\n---\nThe line.\n'],
    ['a block closed at the end of the file', '---\r\nversion: 0.4.9\r\n---'],
    ['an empty block', '---\n---\nThe line.\n'],
    ['a byte order mark', `${BYTE_ORDER_MARK}---\nversion: 0.4.9\n---\nThe line.\n`],
  ])('a bad open log is named with the reason of the stamp: %s', (_name, text) => {
    const directory = changelogs({ folders: { '0.4.8': RELEASED, '0.4.9': text } });
    const faults = OpenFolders.faults({ directory });

    expect(faults).toHaveLength(1);
    expect(faults[0]).toStartWith('0.4.9/log.md: ');
    expect(() => ReleaseStamp.stamped({ text, date: DATE, file: '0.4.9/log.md' })).toThrow(
      faults[0],
    );
  });

  test('right after a stable release no folder is open, and the check passes', () => {
    const directory = changelogs({ folders: { '0.4.8': RELEASED } });

    expect(OpenFolders.faults({ directory })).toEqual([]);
  });
});
