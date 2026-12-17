import { describe, expect, test } from 'bun:test';
import { VulcanConfigSchema } from '../../config/index.ts';
import { RuleStore, RulePacks } from '../../rules/index.ts';
import { bodyOf } from '../helpers/rule-body.helper.ts';

const MOVED = ['V-B-05', 'V-B-09', 'V-C-07', 'V-C-08', 'V-C-20'];
const PACK_RULES = [
  'V-B-05',
  'V-B-09',
  'V-B-12',
  'V-C-07',
  'V-C-08',
  'V-C-20',
  'V-C-21',
  'V-C-22',
  'V-C-23',
  'V-C-24',
  'V-C-25',
  'V-C-26',
  'V-C-27',
  'V-C-29',
  'V-C-30',
  'V-C-32',
  'V-C-34',
  'V-C-49',
  'V-C-51',
  'V-C-52',
  'V-C-56',
  'V-C-57',
  'V-C-58',
  'V-C-59',
  'V-P-14',
  'V-P-15',
  'V-P-16',
  'V-P-17',
];

describe('RulePacks', () => {
  test('the venizia pack is shipped and holds the five rules that left the base, with their IDs, and the rule that was written for it', () => {
    expect(RulePacks.names()).toEqual(['venizia']);
    expect(Object.keys(RulePacks.rowsOf({ name: 'venizia' }))).toEqual(PACK_RULES);
    expect(bodyOf({ id: 'V-C-21' })).toContain('XxxHelper');
    expect(bodyOf({ id: 'V-C-08' })).toContain('TConstValue');
  });

  test('the ecosystem code rules name the API they point at', () => {
    const rows = Object.fromEntries(
      PACK_RULES.map((id) => {
        return [id, bodyOf({ id })];
      }),
    );

    expect(rows['V-C-07']).toContain('An exported function is a static member of a class');
    expect(rows['V-C-07']).toContain('ForeignApplicationTypes.isValid(value)');
    expect(rows['V-C-07']).toContain('getError');
    expect(rows['V-C-08']).toContain('UPPER_CASE');
    expect(rows['V-C-08']).not.toContain('that nothing validates against');
    expect(rows['V-C-21']).toContain('ONE general entry');
    expect(rows['V-C-21']).not.toContain('never `build({ type })`');
    expect(rows['V-C-22']).toContain('`AbstractRestController`');
    expect(rows['V-C-22']).toContain('`BaseRestController`');
    expect(rows['V-C-23']).toContain('ApplicationError.getError');
    expect(rows['V-C-24']).toContain('invoke({ command, args })');
    expect(rows['V-C-25']).toContain('`IIPCChannel`');
    expect(rows['V-C-26']).toContain('ArtifactTypes.define');
    expect(rows['V-C-27']).toContain('`IDuration`');
    expect(rows['V-C-27']).toContain('`windowMs`');
    expect(rows['V-C-29']).toContain('ModelFactory.defineEntity');
    expect(rows['V-C-30']).toContain('only models, datasources and repositories import the ORM');
    expect(rows['V-C-32']).toContain('RouteConfigs');
    expect(rows['V-C-34']).toContain('`index.ts`');
    expect(rows['V-C-49']).toContain('`<name>.<role>.ts`');
    expect(rows['V-C-51']).toContain('`@inject`');
    expect(rows['V-C-52']).toContain('TSDoc');
    expect(rows['V-P-15']).toContain('reuse index');
    expect(rows['V-P-16']).toContain('`docs/wiki`');
    expect(rows['V-P-17']).toContain('consumers');
    expect(rows['V-B-12']).toContain('dist');
  });

  test('a name that is no shipped pack has no rows', () => {
    expect(RulePacks.rowsOf({ name: 'nonsense' })).toEqual({});
    expect(RulePacks.rowsOf({ name: '../rules' })).toEqual({});
  });

  test('which pack holds a rule: a moved rule, and none for a base rule or an unknown one', () => {
    expect(RulePacks.holderOf({ id: 'V-C-20' })).toBe('venizia');
    expect(RulePacks.holderOf({ id: 'V-C-02' })).toBeUndefined();
    expect(RulePacks.holderOf({ id: 'V-Z-99' })).toBeUndefined();
  });

  test('the pack rules are named from the project root, under node_modules', () => {
    expect(RulePacks.pathOf({ name: 'venizia' })).toBe('node_modules/@venizia/vulcan/base/rules');
  });
});

describe('RuleStore.read with packs', () => {
  test('the base alone has none of the moved rules; the venizia pack adds them back', () => {
    const base = RuleStore.read();
    const withPack = RuleStore.read({ packs: ['venizia'] });

    for (const id of MOVED) {
      expect(base[id], id).toBeUndefined();
      expect(withPack[id], id).toStartWith(`| ${id} |`);
    }

    expect(Object.keys(withPack)).toHaveLength(Object.keys(base).length + PACK_RULES.length);
  });

  test('a rule ID is in the base or in a pack, never in both', () => {
    const base = Object.keys(RuleStore.read());

    const veniziaIds = Object.keys(RulePacks.rowsOf({ name: 'venizia' }));

    for (const id of veniziaIds) {
      expect(base, id).not.toContain(id);
    }
  });
});

describe('the packs key of the config', () => {
  test('is empty by default and takes a shipped pack', () => {
    expect(VulcanConfigSchema.parse({}).packs).toEqual([]);
    expect(VulcanConfigSchema.parse({ packs: ['venizia'] }).packs).toEqual(['venizia']);
  });

  test('refuses a pack VULCAN does not ship, and names the ones it does', () => {
    const result = VulcanConfigSchema.safeParse({ packs: ['nonsense'] });

    expect(result.success).toBe(false);
    expect(result.success ? '' : result.error.message).toContain(
      'a rule pack VULCAN ships: venizia',
    );
  });
});
