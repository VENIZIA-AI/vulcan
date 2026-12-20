import { RulesCorpus } from '@venizia/vulcan-atlas';
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { ConfigConstants } from '../../config/common/constants.ts';
import { RuleChecks } from '../../doctor/rule-checks.ts';
import { RuleConstants, RuleFiles, RuleParser, RuleStore } from '../../rules/index.ts';
import type { IRuleFile } from '../../rules/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

const BASE_ID = new RegExp(`^${RuleConstants.BASE_ID_SOURCE}$`);

const ruleOf = (opts: { id: string; aliases?: string[] }): IRuleFile => {
  return {
    id: opts.id,
    aliases: opts.aliases ?? [],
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

afterAll(removeProjects);

const writeRule = (opts: { id: string; extra?: string; folder: string[] }): string => {
  return createProject({
    files: {
      [join(...opts.folder, `${opts.id}.md`)]:
        `---\nid: ${opts.id}\ntitle: T\ndescription: D\ngroup: write\ntopic: boundaries\nenforcement: HARD\n${opts.extra ?? ''}---\n\n# T\n\nA sentence.\n`,
    },
  });
};

describe('rule ID patterns', () => {
  test('a base ID is the old V-W-02 or the new V-W01-001, and nothing between', () => {
    expect(BASE_ID.test('V-W-02')).toBe(true);
    expect(BASE_ID.test('V-W01-001')).toBe(true);
    expect(BASE_ID.test('V-C04-002')).toBe(true);
    expect(BASE_ID.test('V-W-002')).toBe(false);
    expect(BASE_ID.test('V-W1-001')).toBe(false);
    expect(BASE_ID.test('V-W01-01')).toBe(false);
    expect(BASE_ID.test('W01-001')).toBe(false);
  });

  test('a project rule keeps its bare two-digit ID, and the config accepts every form', () => {
    expect(new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}$`).test('P-09')).toBe(true);
    expect(new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}$`).test('V-W01-001')).toBe(false);

    for (const id of ['W-00', 'V-W-02', 'V-W01-001']) {
      expect(ConfigConstants.RULE_ID_PATTERN.test(id)).toBe(true);
    }

    expect(ConfigConstants.RULE_ID_PATTERN.test('V-W01-01')).toBe(false);
  });

  test('a table row and a base reference read the new ID like the old one', () => {
    expect(RuleParser.parseIds({ markdown: '| V-W01-001 | x | y |\n| W-01 | x | y |' })).toEqual([
      'V-W01-001',
      'W-01',
    ]);
    expect(
      RuleParser.parseBaseReferences({ markdown: '| W-01 | Extends V-W01-001 and V-C-56 | x |' }),
    ).toEqual(['V-W01-001', 'V-C-56']);
  });
});

describe('RuleFiles.parse: aliases', () => {
  test('a rule in the new form sits at <group>/<topic>/<ID>.md and carries its old ID as an alias', () => {
    const directory = writeRule({
      id: 'V-W01-001',
      extra: 'aliases: [V-W-02]\n',
      folder: ['write', 'boundaries'],
    });
    const rule = RuleFiles.parse({
      file: join(directory, 'write', 'boundaries', 'V-W01-001.md'),
      directory,
      idPattern: BASE_ID,
      isEnforcementRequired: true,
    });

    expect(rule.id).toBe('V-W01-001');
    expect(rule.aliases).toEqual(['V-W-02']);
  });

  test('a rule without aliases has none, and an alias that is no ID is refused', () => {
    const plain = writeRule({ id: 'V-W-02', folder: ['write', 'boundaries'] });

    expect(
      RuleFiles.parse({
        file: join(plain, 'write', 'boundaries', 'V-W-02.md'),
        directory: plain,
        idPattern: BASE_ID,
        isEnforcementRequired: true,
      }).aliases,
    ).toEqual([]);

    const bad = writeRule({
      id: 'V-W-02',
      extra: 'aliases: [nope]\n',
      folder: ['write', 'boundaries'],
    });

    expect(() => {
      return RuleFiles.parse({
        file: join(bad, 'write', 'boundaries', 'V-W-02.md'),
        directory: bad,
        idPattern: BASE_ID,
        isEnforcementRequired: true,
      });
    }).toThrow('aliases');
  });
});

describe('RuleStore.canonicalOf', () => {
  const rules = [ruleOf({ id: 'V-W01-001', aliases: ['V-W-02'] }), ruleOf({ id: 'V-C-29' })];

  test('an alias gives the rule it moved to, an ID itself, and an unknown ID itself', () => {
    expect(RuleStore.canonicalOf({ id: 'V-W-02', rules })).toBe('V-W01-001');
    expect(RuleStore.canonicalOf({ id: 'V-W01-001', rules })).toBe('V-W01-001');
    expect(RuleStore.canonicalOf({ id: 'V-C-29', rules })).toBe('V-C-29');
    expect(RuleStore.canonicalOf({ id: 'V-X-99', rules })).toBe('V-X-99');
  });

  test('without rules it reads the shipped ones, whose aliases are the earlier IDs', () => {
    expect(RuleStore.canonicalOf({ id: 'V-W-02' })).toBe('V-W01-001');
    expect(RuleStore.canonicalOf({ id: 'V-W01-001' })).toBe('V-W01-001');
  });
});

describe('a lookup by an old ID finds the rule that moved', () => {
  const shipped = writeRule({
    id: 'V-W01-001',
    extra: 'aliases: [V-W-02]\n',
    folder: ['write', 'boundaries'],
  });
  const query = { root: shipped, packs: [], shipped };

  test('get takes the old ID and answers with the new one', () => {
    const [rule] = RulesCorpus.get({ ...query, ids: ['V-W-02'] });

    expect(rule?.id).toBe('V-W01-001');
    expect(RulesCorpus.get({ ...query, ids: ['V-W01-001'] })[0]?.id).toBe('V-W01-001');
  });

  test('search for an old ID alone finds the rule first', () => {
    expect(RulesCorpus.search({ ...query, query: 'V-W-02' })[0]?.id).toBe('V-W01-001');
  });
});

describe('a config that names an alias', () => {
  const rules = [ruleOf({ id: 'V-W01-001', aliases: ['V-W-02'] }), ruleOf({ id: 'V-C-29' })];

  test('canonicalChoices moves an alias key to its rule, and the current key wins over an alias', () => {
    expect(RuleStore.canonicalChoices({ chosen: { 'V-W-02': 'a', 'V-C-29': 'b' }, rules })).toEqual(
      {
        'V-W01-001': 'a',
        'V-C-29': 'b',
      },
    );
    expect(
      RuleStore.canonicalChoices({ chosen: { 'V-W01-001': 'new', 'V-W-02': 'old' }, rules }),
    ).toEqual({ 'V-W01-001': 'new' });
  });

  test('canonicalChoices keeps the first of two aliases of one rule only when the later one overwrites it', () => {
    const two = [ruleOf({ id: 'V-W01-001', aliases: ['V-W-02', 'V-W-09'] })];

    expect(
      RuleStore.canonicalChoices({ chosen: { 'V-W-02': 'a', 'V-W-09': 'b' }, rules: two }),
    ).toEqual({ 'V-W01-001': 'b' });
  });

  test('doctor says an alias is ignored when the rule is set by its new ID or by another alias', () => {
    const both = [ruleOf({ id: 'V-W01-001', aliases: ['V-W-02', 'V-W-09'] })];

    const messages = (chosen: Record<string, string>) => {
      return RuleChecks.checkConfigRuleAliases({
        configFile: 'c',
        config: {
          rules: chosen,
          digest: { oftenDropped: [] },
          guard: { writes: { commands: [] } },
        },
        rules: both,
      }).map((violation) => {
        return violation.message;
      });
    };

    expect(messages({ 'V-W-02': 'a', 'V-W01-001': 'b' })).toEqual([
      'rules: V-W-02 is ignored - V-W01-001 is set; remove V-W-02',
    ]);
    expect(messages({ 'V-W-02': 'a', 'V-W-09': 'b' })).toEqual([
      'rules: V-W-02 is ignored - V-W-09 names V-W01-001 too; remove V-W-02',
      'rules: V-W-09 is now V-W01-001 - write the new ID',
    ]);
  });

  test('aliasesIn lists only the IDs that are aliases, with the ID to write', () => {
    expect(RuleStore.aliasesIn({ ids: ['V-W-02', 'V-W01-001', 'V-C-29', 'X-01'], rules })).toEqual([
      { id: 'V-W-02', canonical: 'V-W01-001' },
    ]);
  });

  test('doctor warns for an alias in rules, digest.oftenDropped and guard.writes.commands, and for nothing else', () => {
    const config = {
      rules: { 'V-W-02': 'x', 'V-C-29': 'y' },
      digest: { oftenDropped: ['V-W-02', 'V-C-29'] },
      guard: { writes: { commands: [{ rule: 'V-W-02' }] } },
    };
    const messages = RuleChecks.checkConfigRuleAliases({
      configFile: 'c',
      config,
      rules,
    }).map((violation) => {
      return violation.message;
    });

    expect(messages).toEqual([
      'rules: V-W-02 is now V-W01-001 - write the new ID',
      'digest.oftenDropped: V-W-02 is now V-W01-001 - write the new ID',
      'guard.writes.commands: V-W-02 is now V-W01-001 - write the new ID',
    ]);
  });
});
