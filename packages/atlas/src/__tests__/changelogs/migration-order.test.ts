import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { VersionFolders } from '#src/changelogs/version-folder';

const CHANGELOGS = join(import.meta.dir, '../../../../../docs/wiki/content/changelogs');

describe('the 0.5.1 migration blocks of this repository', () => {
  test('rules-tree is read before rule-ids, because rule-ids rewrites the tree that rules-tree makes', () => {
    const folder = VersionFolders.readOne({ directory: CHANGELOGS, name: '0.5.1' });
    const ids = folder.items
      .filter((item) => {
        return folder.blocks[item.id] !== undefined;
      })
      .map((item) => {
        return item.id;
      });

    expect(ids).toContain('rules-tree');
    expect(ids).toContain('rule-ids');
    expect(ids.indexOf('rules-tree')).toBeLessThan(ids.indexOf('rule-ids'));
  });
});
