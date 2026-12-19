import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RuleStore } from '../../rules/store.ts';

const PAGES = join(import.meta.dir, '../../../../../docs/wiki/content/references/rules');

const MECHANISM = /\b(HARD|SOFT|LINT)\b/g;

/** The words a table row shows for how a rule is enforced: `slot` for a slot, then each of HARD, SOFT and LINT the text names, in order. */
const mechanismsOf = (opts: { enforcement: string }): string => {
  const words = [...opts.enforcement.matchAll(MECHANISM)].map((match) => {
    return match[1] ?? '';
  });

  return [...new Set(/^slot/i.test(opts.enforcement) ? ['slot', ...words] : words)].join(', ');
};

const rowsOf = (opts: { page: string }): Map<string, string> => {
  const text = readFileSync(join(PAGES, opts.page), 'utf8');
  const rows = [...text.matchAll(/^\| `(V-[A-Z]\d\d-\d{3})` \| (.*) \| (.*) \|$/gm)];

  return new Map(
    rows.map((row) => {
      return [row[1] ?? '', `${row[2]} | ${row[3]}`];
    }),
  );
};

// The pages list the rules; the rule files hold their text, so a row carries only the title and the mechanism of the file and this test keeps both true.
describe('the rules reference lists the rule files', () => {
  const base = rowsOf({ page: 'base-rules.md' });
  const pack = rowsOf({ page: 'packs.md' });
  const files = RuleStore.files();

  for (const rule of files) {
    const isPack = rule.packs.length > 0;

    test(`${rule.id} is a row of ${isPack ? 'packs.md' : 'base-rules.md'} with its title and mechanism`, () => {
      const rows = isPack ? pack : base;

      expect(rows.get(rule.id)).toBe(
        `${rule.title} | ${mechanismsOf({ enforcement: rule.enforcement })}`,
      );
    });
  }

  test('no row names a rule that has no file', () => {
    const ids = new Set(
      files.map((rule) => {
        return rule.id;
      }),
    );

    const listed = [...base.keys(), ...pack.keys()];

    for (const id of listed) {
      expect(ids.has(id), id).toBe(true);
    }
  });

  test('a rule is on one page only', () => {
    const baseIds = [...base.keys()];

    for (const id of baseIds) {
      expect(pack.has(id), id).toBe(false);
    }
  });
});
