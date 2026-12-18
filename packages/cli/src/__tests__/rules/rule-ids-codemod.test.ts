import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuleIdsCodemod } from '../../rules/index.ts';
import type { IRuleFile } from '../../rules/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const ruleOf = (opts: { id: string; aliases: string[] }): IRuleFile => {
  return {
    id: opts.id,
    aliases: opts.aliases,
    title: 't',
    description: 'd',
    group: 'write',
    topic: 'boundaries',
    enforcement: 'e',
    packs: [],
    sentence: 's',
    body: 'b',
  };
};

const RULES = [
  ruleOf({ id: 'V-W01-001', aliases: ['V-W-02'] }),
  ruleOf({ id: 'V-W01-002', aliases: ['V-W-03'] }),
  ruleOf({ id: 'V-C04-002', aliases: ['V-C-29'] }),
];

const FILES: Record<string, string> = {
  '.configs/vulcan.config.mts':
    "export default { rules: { 'V-W-01': 'x' }, digest: { oftenDropped: ['V-W-02', 'V-C-29'] } };\n",
  '.agents/rules/code/general/C-01.md':
    'Extends V-C-29 and V-W-03, not V-W-02x or V-W-020, and keeps V-W01-001.\n',
  '.agents/rules/code/general/C-02.md': 'Nothing to change here: V-B-03 is not an alias.\n',
};

const run = (opts: { files?: Record<string, string>; isReverse?: boolean }) => {
  const files = opts.files ?? FILES;

  return RuleIdsCodemod.run({
    read: (path) => {
      return files[path];
    },
    list: () => {
      return Object.keys(files);
    },
    map: RuleIdsCodemod.mapOf({ rules: RULES, isReverse: opts.isReverse }),
  });
};

/** The files after the changes of a result, the rest as they were. */
const applied = (opts: { result: ReturnType<typeof run> }): Record<string, string> => {
  const changes = opts.result.ok ? opts.result.changes : [];

  return Object.fromEntries(
    Object.entries(FILES).map(([path, text]) => {
      return [
        path,
        changes.find((change) => {
          return change.path === path;
        })?.text ?? text,
      ];
    }),
  );
};

describe('RuleIdsCodemod.mapOf', () => {
  test('maps each alias to its rule, and back with isReverse', () => {
    expect(RuleIdsCodemod.mapOf({ rules: RULES })).toEqual({
      'V-W-02': 'V-W01-001',
      'V-W-03': 'V-W01-002',
      'V-C-29': 'V-C04-002',
    });
    expect(RuleIdsCodemod.mapOf({ rules: RULES, isReverse: true })).toEqual({
      'V-W01-001': 'V-W-02',
      'V-W01-002': 'V-W-03',
      'V-C04-002': 'V-C-29',
    });
  });

  test('the shipped rules have no alias yet, so the map is empty', () => {
    expect(RuleIdsCodemod.mapOf({})).toEqual({});
  });
});

describe('RuleIdsCodemod.run', () => {
  test('rewrites the IDs of the map as whole words, in the config and the rules, and no other', () => {
    const result = run({});

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.changes).toEqual([
      {
        path: '.configs/vulcan.config.mts',
        text: "export default { rules: { 'V-W-01': 'x' }, digest: { oftenDropped: ['V-W01-001', 'V-C04-002'] } };\n",
      },
      {
        path: '.agents/rules/code/general/C-01.md',
        text: 'Extends V-C04-002 and V-W01-002, not V-W-02x or V-W-020, and keeps V-W01-001.\n',
      },
    ]);
    expect(result.notes).toEqual(['rule-ids: 4 IDs in 2 files']);
  });

  test('--reverse puts the earlier IDs back', () => {
    const forward = run({});
    const files = applied({ result: forward });
    const back = run({ files, isReverse: true });

    expect(
      back.ok &&
        back.changes.map((change) => {
          return change.text;
        }),
    ).toContain('Extends V-C-29 and V-W-03, not V-W-02x or V-W-020, and keeps V-W-02.\n');
  });

  test('a second run changes nothing', () => {
    const forward = run({});
    const files = applied({ result: forward });
    const again = run({ files });

    expect(again.ok && again.changes).toEqual([]);
  });
});

describe('vulcan config codemod rule-ids', () => {
  test('is listed, and with no alias shipped it writes nothing', () => {
    const root = createProject({ files: FILES });

    expect(runCli({ args: ['config', 'codemod', '--list'], cwd: root }).stdout).toContain(
      'rule-ids',
    );

    const result = runCli({ args: ['config', 'codemod', 'rule-ids', '.', '--write'], cwd: root });

    expect(result.code, result.stderr).toBe(0);
    expect(readFileSync(join(root, '.agents/rules/code/general/C-01.md'), 'utf8')).toBe(
      FILES['.agents/rules/code/general/C-01.md'],
    );
    expect(existsSync(join(root, '.agents/rules/code/general/C-02.md'))).toBe(true);
  });

  test('--reverse is accepted', () => {
    const root = createProject({ files: FILES });

    expect(
      runCli({ args: ['config', 'codemod', 'rule-ids', '.', '--reverse'], cwd: root }).code,
    ).toBe(0);
  });
});
