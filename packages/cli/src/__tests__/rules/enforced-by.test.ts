import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { RuleStore } from '../../rules/index.ts';

const cellOf = (opts: { row: string }): string => {
  return opts.row.split('|').slice(-2, -1).join('').trim();
};

const CELLS = Object.entries(RuleStore.read({ packs: ['venizia'] })).map(([id, row]) => {
  return [id, cellOf({ row })] as const;
});

describe('the Enforced by column says what really enforces a rule', () => {
  test.each(CELLS)('%s opens with a mechanism the vocabulary defines', (_id, cell) => {
    expect(cell).toMatch(/^(HARD|SOFT|LINT|slot)\b/);
  });

  test.each(
    CELLS.filter(([, cell]) => {
      return cell.startsWith('HARD');
    }),
  )('%s names only guards that ship (their modules are the one guard process)', (_id, cell) => {
    const hooks = [...cell.matchAll(/\bguard-[a-z]+\b/g)].map((match) => {
      return match[0];
    });

    expect(hooks.length).toBeGreaterThan(0);

    for (const hook of hooks) {
      expect(existsSync(join(BASE_DIRECTORY, '..', 'src', 'hooks', `${hook}.ts`)), hook).toBe(true);
    }
  });

  test('no cell leans on the session-start digest, which holds no rule text', () => {
    for (const [id, cell] of CELLS) {
      expect(cell, id).not.toMatch(/session[- ](start )?digest/i);
    }
  });

  test('the cells the review found wrong now say what holds', () => {
    const cell = Object.fromEntries(CELLS);

    expect(cell['V-B01-001']).toMatch(/^HARD .*guard-outside.*SOFT for the rest$/);
    expect(cell['V-W00-001']).toMatch(/^HARD .*guard-git.*SOFT for every other action/);
    expect(cell['V-S03-001']).toContain('`vulcan project doctor`');
    expect(cell['V-C09-002']).toContain('consistent-type-assertions');
    expect(cell['V-C03-001']).toContain('no-silent-catch');
    expect(cell['V-C05-002']).toContain('no-await-new-chain');

    for (const id of ['V-P00-002', 'V-P00-003', 'V-B00-002']) {
      expect(cell[id], id).toContain('the rules block of AGENTS.md');
    }
  });
});
