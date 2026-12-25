import { describe, expect, test } from 'bun:test';
import { VulcanConfigSchema } from '../../config/index.ts';
import { RulePacks, RuleStore } from '../../rules/index.ts';
import { bodyOf } from '../helpers/rule-body.helper.ts';

const MOVED = ['V-B02-001', 'V-B02-002', 'V-C08-002', 'V-C09-001', 'V-C05-002'];

const PACK_RULES = [
  'V-B02-001',
  'V-B02-002',
  'V-B03-004',
  'V-C08-002',
  'V-C09-001',
  'V-C05-002',
  'V-C01-001',
  'V-C01-002',
  'V-C03-002',
  'V-C05-003',
  'V-C09-004',
  'V-C04-001',
  'V-C09-005',
  'V-C09-006',
  'V-C04-002',
  'V-C04-003',
  'V-C04-004',
  'V-C07-001',
  'V-C07-002',
  'V-C04-005',
  'V-C04-006',
  'V-C04-007',
  'V-C04-008',
  'V-C04-009',
  'V-C04-010',
  'V-C02-003',
  'V-C00-001',
  'V-C00-002',
  'V-C00-003',
  'V-C00-004',
  'V-P00-004',
  'V-P00-005',
  'V-P03-001',
  'V-P03-002',
];

describe('RulePacks', () => {
  test('the venizia pack is shipped and holds the five rules that left the base, with their IDs, and the rule that was written for it', () => {
    expect(RulePacks.names()).toEqual(['venizia']);
    expect(Object.keys(RulePacks.rowsOf({ name: 'venizia' }))).toEqual(
      [...PACK_RULES].sort((left, right) => {
        return left.localeCompare(right);
      }),
    );
    expect(bodyOf({ id: 'V-C01-001' })).toContain('XxxHelper');
    expect(bodyOf({ id: 'V-C09-001' })).toContain('TConstValue');
  });

  test('the ecosystem code rules name the API they point at', () => {
    const rows = Object.fromEntries(
      PACK_RULES.map((id) => {
        return [id, bodyOf({ id })];
      }),
    );

    expect(rows['V-C08-002']).toContain('An exported function is a static member of a class');
    expect(rows['V-C08-002']).toContain('ForeignApplicationTypes.isValid(value)');
    expect(rows['V-C08-002']).toContain('getError');
    expect(rows['V-C09-001']).toContain('UPPER_CASE');
    expect(rows['V-C09-001']).not.toContain('that nothing validates against');
    expect(rows['V-C01-001']).toContain('ONE general entry');
    expect(rows['V-C01-001']).not.toContain('never `build({ type })`');
    expect(rows['V-C01-002']).toContain('`AbstractRestController`');
    expect(rows['V-C01-002']).toContain('`BaseRestController`');
    expect(rows['V-C03-002']).toContain('ApplicationError.getError');
    expect(rows['V-C05-003']).toContain('invoke({ command, args })');
    expect(rows['V-C09-004']).toContain('`IIPCChannel`');
    expect(rows['V-C04-001']).toContain('ArtifactTypes.define');
    expect(rows['V-C09-005']).toContain('`@venizia/no-unit-suffixed-quantity`');
    expect(rows['V-C09-005']).toContain('`requireMilliseconds`');
    expect(rows['V-C09-006']).toContain('`TValueOrPromise<T>`');
    expect(rows['V-C09-006']).toContain('`@venizia/prefer-shared-value-types`');
    expect(rows['V-C04-006']).toContain('V-P03-002');
    expect(rows['V-C09-005']).toContain('`IDuration`');
    expect(rows['V-C09-005']).toContain('`timeoutMs`');
    expect(rows['V-C09-005']).toContain('`ISize`');
    expect(rows['V-C09-005']).toContain('`maxBytes`');
    expect(rows['V-C09-005']).toContain('`<Kind>Units extends ConstClass`');
    expect(rows['V-C04-002']).toContain('ModelFactory.defineEntity');
    expect(rows['V-C04-003']).toContain('only models, datasources and repositories import the ORM');
    expect(rows['V-C04-004']).toContain('RouteConfigs');
    expect(rows['V-C04-004']).toContain('the logic is in a service');
    expect(rows['V-C04-003']).toContain('a controller only for one plain call (V-C04-004)');
    expect(rows['V-C04-007']).toContain('One change per migration');
    expect(rows['V-C00-004']).toContain('`Execution.run`');
    expect(rows['V-C00-004']).toContain('`Execution.fireAndForget` is not covered');
    expect(rows['V-C07-001']).toContain('`index.ts`');
    expect(rows['V-C07-002']).toContain('`<name>.<role>.ts`');
    expect(rows['V-C04-005']).toContain('`@inject`');
    expect(rows['V-C02-003']).toContain('TSDoc');
    expect(rows['V-P00-005']).toContain('reuse index');
    expect(rows['V-P03-001']).toContain('`docs/wiki`');
    expect(rows['V-P03-002']).toContain('consumers');
    expect(rows['V-B03-004']).toContain('dist');
  });

  test('a name that is no shipped pack has no rows', () => {
    expect(RulePacks.rowsOf({ name: 'nonsense' })).toEqual({});
    expect(RulePacks.rowsOf({ name: '../rules' })).toEqual({});
  });

  test('which pack holds a rule: a moved rule, and none for a base rule or an unknown one', () => {
    expect(RulePacks.holderOf({ id: 'V-C05-002' })).toBe('venizia');
    expect(RulePacks.holderOf({ id: 'V-C05-001' })).toBeUndefined();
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
