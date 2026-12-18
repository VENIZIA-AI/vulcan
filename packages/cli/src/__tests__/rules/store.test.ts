import { describe, expect, test } from 'bun:test';
import { RuleConstants, RuleStore } from '../../rules/index.ts';

const ROW = '| V-W01-001 | **Never write to a database.** | HARD |';

describe('RuleStore.textOf', () => {
  test('is the rule without its ID: the sentence, a bar, the enforcement', () => {
    expect(RuleStore.textOf({ row: ROW })).toBe('**Never write to a database.** | HARD');
  });

  test('collapses runs of whitespace, so the text does not depend on how the row is padded', () => {
    expect(
      RuleStore.textOf({ row: '|  V-W01-001  |  **Never   write  to a database.**  |   HARD   |' }),
    ).toBe(RuleStore.textOf({ row: ROW }));
  });
});

describe('RuleStore.hashOf', () => {
  test('is the same for the same rule however the row is padded, and for another ID cell', () => {
    expect(RuleStore.hashOf({ row: '|V-W01-001|  **Never write to a database.**|HARD|' })).toBe(
      RuleStore.hashOf({ row: ROW }),
    );
  });

  test('changes when the sentence or the enforcement changes', () => {
    const hash = RuleStore.hashOf({ row: ROW });

    expect(
      RuleStore.hashOf({ row: '| V-W01-001 | **Never write to a cache.** | HARD |' }),
    ).not.toBe(hash);
    expect(
      RuleStore.hashOf({ row: '| V-W01-001 | **Never write to a database.** | SOFT |' }),
    ).not.toBe(hash);
  });

  test('is a full SHA-256 in hex', () => {
    expect(RuleStore.hashOf({ row: ROW })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('RuleStore.read', () => {
  test('holds the base rules, and a pack adds its own', () => {
    const base = RuleStore.read();
    const withPack = RuleStore.read({ packs: ['venizia'] });

    expect(Object.keys(base)).toContain('V-W01-001');
    expect(Object.keys(base)).not.toContain('V-C01-001');
    expect(Object.keys(withPack)).toContain('V-C01-001');
  });
});

describe('RuleStore.files', () => {
  const rules = RuleStore.files();

  test('holds every shipped rule once, each in the group of its ID letter', () => {
    expect(rules.length).toBeGreaterThanOrEqual(48);
    expect(
      new Set(
        rules.map((rule) => {
          return rule.id;
        }),
      ).size,
    ).toBe(rules.length);

    for (const rule of rules) {
      expect(rule.group, rule.id).toBe(RuleConstants.GROUP_BY_LETTER[rule.id.split('-')[1]]);
    }
  });

  test('gives each rule a sentence, an enforcement and a description a search can show', () => {
    for (const rule of rules) {
      expect(rule.sentence.length, rule.id).toBeGreaterThan(20);
      expect(rule.sentence, rule.id).not.toStartWith('#');
      expect(rule.enforcement.length, rule.id).toBeGreaterThan(0);
      expect(rule.description.length, rule.id).toBeLessThanOrEqual(160);
    }
  });

  test('lists the base rules first, by group and ID, then the pack rules by ID', () => {
    const base = rules
      .filter((rule) => {
        return rule.packs.length === 0;
      })
      .map((rule) => {
        return rule.id;
      });

    expect(
      rules.slice(0, base.length).map((rule) => {
        return rule.id;
      }),
    ).toEqual(base);
    expect(base.slice(0, 4)).toEqual(['V-W02-001', 'V-W01-001', 'V-W01-002', 'V-W00-001']);
    expect(base.at(-1)).toBe('V-C06-005');
    expect(RuleStore.packNames()).toEqual(['venizia']);
  });
});
