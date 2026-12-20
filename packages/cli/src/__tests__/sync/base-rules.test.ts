import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ManifestConstants, ProjectManifest } from '../../manifest/index.ts';
import { RuleStore } from '../../rules/index.ts';
import { BaseRulesDiff } from '../../sync/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const PROJECT = {
  '.configs/vulcan.config.mts':
    "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
  'AGENTS.md': '# x\n',
};

const DIFF_LINE = /^ {2}(?:added|changed|removed) +V-/m;

const runSync = (opts: { root: string; args?: string[] }) => {
  return runCli({ args: ['project', 'sync', ...(opts.args ?? [])], cwd: opts.root });
};

const readBaseHashes = (opts: { root: string }): Record<string, string> => {
  return JSON.parse(readFileSync(join(opts.root, ManifestConstants.FILE), 'utf8')).rules.base;
};

/** A project synced against an older base: V-C05-001 is new, V-W01-001 reworded, V-W-99 no longer in the base. */
const createUpgradedProject = (): string => {
  const root = createProject({ files: PROJECT });

  runSync({ root });

  const file = join(root, ManifestConstants.FILE);
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const base = Object.entries(manifest.rules.base).filter(([id]) => {
    return id !== 'V-C05-001';
  });

  manifest.rules.base = {
    ...Object.fromEntries(base),
    'V-W01-001': '00000000',
    'V-W-99': 'ffffffff',
  };
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);

  return root;
};

describe('the base diff after an upgrade, when only the manifest of the earlier release exists', () => {
  test('the hashes come from the old file, so the first sync still reports what changed', () => {
    const root = createProject({ files: PROJECT });

    runSync({ root });

    const file = join(root, ManifestConstants.FILE);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));

    manifest.rules.base = { 'V-W01-001': '00000000', 'V-W-99': 'ffffffff' };
    mkdirSync(join(root, '.agents'), { recursive: true });
    writeFileSync(join(root, ManifestConstants.LEGACY_FILE), JSON.stringify(manifest));
    rmSync(file);

    const changes = BaseRulesDiff.diff({ root }).map((change) => {
      return change.id;
    });

    expect(changes).toContain('V-W01-001');
    expect(changes).toContain('V-W-99');
    expect(changes).toContain('V-C05-001');
  });
});

describe('the base diff', () => {
  test('a first sync, with no manifest yet, prints no diff', () => {
    const root = createProject({ files: PROJECT });

    expect(BaseRulesDiff.diff({ root })).toEqual([]);
    expect(runSync({ root }).stderr).not.toMatch(DIFF_LINE);
  });

  test('sync prints each added, changed and removed base rule with its new text, then rewrites the hashes', () => {
    const root = createUpgradedProject();
    const result = runSync({ root });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain(
      '  added     V-C05-001 **One options object first, at most 5 parameters.**',
    );
    expect(result.stderr).toContain('  changed   V-W01-001 Never write to a database.');
    expect(result.stderr).toContain('  removed   V-W-99\n');
    expect(result.stderr.match(new RegExp(DIFF_LINE.source, 'gm'))).toHaveLength(3);
    expect(readBaseHashes({ root })).toEqual(ProjectManifest.buildBaseRuleHashes());
  });

  test('a second sync prints no diff', () => {
    const root = createUpgradedProject();

    runSync({ root });
    expect(runSync({ root }).stderr).not.toMatch(DIFF_LINE);
  });

  test('--dry-run prints the diff and writes nothing', () => {
    const root = createUpgradedProject();
    const before = readFileSync(join(root, ManifestConstants.FILE), 'utf8');

    expect(runSync({ root, args: ['--dry-run'] }).stderr).toContain('  changed       V-W01-001');
    expect(readFileSync(join(root, ManifestConstants.FILE), 'utf8')).toBe(before);
  });
});

describe('the base diff after the rule IDs changed', () => {
  test('a manifest keyed by the earlier IDs reports no rule added or removed', () => {
    const root = createProject({ files: PROJECT });

    runSync({ root });

    const file = join(root, ManifestConstants.FILE);
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    // An earlier release hashed the row it wrote with the earlier ID in it.
    const earlier = Object.fromEntries(
      RuleStore.files().flatMap((rule) => {
        return rule.aliases.map((alias) => {
          const row = `| ${alias} | ${rule.sentence} | ${rule.enforcement} |`;

          return [rule.id, [alias, RuleStore.hashOf({ row })]];
        });
      }),
    );

    manifest.rules.base = Object.fromEntries(
      Object.entries(manifest.rules.base).map(([id, hash]) => {
        const [alias, full] = earlier[id] ?? [id, String(hash)];

        return [alias, full.slice(0, String(hash).length)];
      }),
    );
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);

    expect(Object.keys(manifest.rules.base)).toContain('V-W-02');
    expect(BaseRulesDiff.diff({ root })).toEqual([]);
    expect(runSync({ root }).stderr).not.toMatch(DIFF_LINE);
    expect(readBaseHashes({ root })).toEqual(ProjectManifest.buildBaseRuleHashes());
  });
});

describe('rule packs in the manifest hashes and the sync report', () => {
  const withPack = (opts: { packs: boolean }): string => {
    return createProject({
      files: {
        ...PROJECT,
        '.configs/vulcan.config.mts': `export default { agent: { rules: { 'V-W02-001': 'read-only' }${opts.packs ? ", packs: ['venizia']" : ''} } };\n`,
      },
    });
  };

  const MOVED = ['V-B02-001', 'V-B02-002', 'V-C08-002', 'V-C09-001', 'V-C05-002'];

  test('the pack rules are hashed only when the project turns the pack on', () => {
    const off = withPack({ packs: false });
    const on = withPack({ packs: true });

    runSync({ root: off });
    runSync({ root: on });

    for (const id of MOVED) {
      expect(readBaseHashes({ root: off })[id], id).toBeUndefined();
      expect(readBaseHashes({ root: on })[id], id).toHaveLength(8);
    }
  });

  test('turning the pack on after a sync reports its rules as added; a second sync is quiet', () => {
    const root = withPack({ packs: false });

    runSync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      "export default { agent: { rules: { 'V-W02-001': 'read-only' }, packs: ['venizia'] } };\n",
    );

    const first = runSync({ root });
    const second = runSync({ root });

    for (const id of MOVED) {
      expect(first.stderr, id).toMatch(new RegExp(`^ {2}added +${id} `, 'm'));
    }

    expect(second.stderr).not.toMatch(DIFF_LINE);
  });
});
