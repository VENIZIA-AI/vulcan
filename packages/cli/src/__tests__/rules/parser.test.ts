import { describe, expect, test } from 'bun:test';
import { RuleStore, RuleParser, RuleSlots } from '../../rules/index.ts';
import { bodyOf } from '../helpers/rule-body.helper.ts';

describe('RuleParser.parseIds', () => {
  test('reads plain and bold ID cells in table order and skips the header', () => {
    const markdown = '| ID | Rule |\n|---|---|\n| W-01 | a |\n| **P-09** | b |\n| text | c |\n';

    expect(RuleParser.parseIds({ markdown })).toEqual(['W-01', 'P-09']);
  });

  test('reads namespaced base IDs next to bare project IDs', () => {
    const markdown = '| V-W02-001 | a |\n| **V-C08-001** | b |\n| W-06 | c |\n';

    expect(RuleParser.parseIds({ markdown })).toEqual(['V-W02-001', 'V-C08-001', 'W-06']);
  });

  test('the shipped base: W8 S7 P11 B8 + the C group, 48 rules, every ID unique', () => {
    const ids = RuleParser.parseIds({
      markdown: Object.values(RuleStore.read()).join('\n'),
    });

    expect(ids).toHaveLength(48);
    expect(
      ids.every((id) => {
        return id.startsWith('V-');
      }),
    ).toBe(true);
    expect(ids).toContain('V-W02-001');
    expect(
      ids.filter((id) => {
        return id.startsWith('V-C');
      }),
    ).toHaveLength(15);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('the IDs the base dropped are no rows of the tables', () => {
    const ids = RuleParser.parseIds({
      markdown: Object.values(RuleStore.read()).join('\n'),
    });

    for (const retired of [
      'V-W-05',
      'V-C-03',
      'V-C-05',
      'V-P-01',
      'V-C-15',
      'V-C-17',
      'V-W-04',
      'V-S-07',
      'V-P-03',
      'V-P-09',
      'V-B-01',
      'V-B-06',
      'V-C-12',
      'V-C-16',
      'V-C-19',
    ]) {
      expect(ids).not.toContain(retired);
    }
  });

  test('V-C05-001: one options object first, at most 5 parameters, enforced by the house lint', () => {
    const rows = RuleParser.extractRows({
      markdown: Object.values(RuleStore.read()).join('\n'),
    });
    const row =
      rows.find((line) => {
        return line.includes('| V-C05-001 |');
      }) ?? '';

    expect(row).toContain('One options object first, at most 5 parameters');
    expect(row).toContain('isValidName({ name })');
    expect(row).toContain('@venizia/max-params-own');
    expect(row).not.toContain('IStorageHelper');
  });

  test('V-C09-003 binds no stack; V-P01-001 is design the surface first', () => {
    const rows = RuleParser.extractRows({
      markdown: Object.values(RuleStore.read()).join('\n'),
    });

    const rowOf = (opts: { id: string }): string => {
      return (
        rows.find((row) => {
          return row.includes(`| ${opts.id} |`);
        }) ?? ''
      );
    };

    expect(rowOf({ id: 'V-C09-003' })).not.toMatch(/Drizzle|Hono|PostgreSQL|SQLite/);
    expect(rowOf({ id: 'V-C09-003' })).toMatch(/derived types over duplicates/i);
    expect(rowOf({ id: 'V-P01-001' })).toContain('surface');
    expect(rowOf({ id: 'V-P01-001' })).not.toContain('gate: planned');
  });
});

describe('RuleParser.parseBaseReferences', () => {
  test('reads Extends lists in rule rows and every V- ID in a first cell, once each, in order', () => {
    const markdown = [
      '| **W-00** | **Extends V-W02-001 (slot).** mine | SOFT |',
      '| **S-01** | **Extends V-S03-001 and V-S03-002.** mine | SOFT |',
      '| **P-01** | Extends V-P01-001, V-P00-001 and V-W02-001. mine | SOFT |',
      '| V-W01-001, V-W01-002 | the guard asks | Asks |',
      '| **V-C08-001** | quoted | SOFT |',
    ].join('\n');

    expect(RuleParser.parseBaseReferences({ markdown })).toEqual([
      'V-W02-001',
      'V-S03-001',
      'V-S03-002',
      'V-P01-001',
      'V-P00-001',
      'V-W01-001',
      'V-W01-002',
      'V-C08-001',
    ]);
  });

  test('a V- ID in prose or in a later cell is not a reference', () => {
    const markdown =
      'Extends V-Z-99 in prose.\n| ID | Rule |\n|---|---|\n| W-06 | like V-Z-98 | V-Z-97 |\n';

    expect(RuleParser.parseBaseReferences({ markdown })).toEqual([]);
  });
});

describe('RuleStore.read', () => {
  test('every base rule ID maps to its row', () => {
    const rules = RuleStore.read();

    expect(Object.keys(rules)).toHaveLength(48);
    expect(rules['V-W01-001']).toStartWith('| V-W01-001 | Never write to a database.');
  });

  test('the agent-work rules are present, each with its own key phrase', () => {
    const phrases: Record<string, string> = {
      'V-W00-001': 'Approval has a card',
      'V-P00-003': 'does it need to exist at all?',
      'V-P01-004': 'Ask once, with a recommendation',
      'V-P02-001': 'answer first',
      'V-P01-005': 'Delegate by kind',
      'V-P02-002': 'Name the flow',
      'V-B00-002': '// SHORTCUT: <what>, <why>, <revisit when>',
      'V-B01-001': 'Leave no trace',
    };

    const phrasesEntries = Object.entries(phrases);

    for (const [id, phrase] of phrasesEntries) {
      expect(bodyOf({ id })).toContain(phrase);
    }
  });

  test('each merged rule carries the sentence of the rule it took in', () => {
    const survivors: Record<string, string[]> = {
      'V-W00-001': ['deleting files you did not create'],
      'V-S03-001': ['logs, errors, telemetry'],
      'V-P01-001': ['no implementation before approval'],
      'V-P00-003': [
        'a second style for something that already has one is a defect',
        'One concept has one implementation',
      ],
      'V-P02-001': ['Lead with the answer', 'ends with a done report'],
      'V-B03-002': ['Write the failing test first'],
      'V-C05-001': ['Options that serve one concern live in one named sub-object'],
      'V-C06-002': [
        'Small never cuts safety',
        'input validation, error handling, security checks or data safety',
      ],
    };

    const survivorsEntries = Object.entries(survivors);

    for (const [id, sentences] of survivorsEntries) {
      for (const sentence of sentences) {
        expect(bodyOf({ id }), id).toContain(sentence);
      }
    }
  });

  test('V-C06-002 says small is not golfed', () => {
    expect(bodyOf({ id: 'V-C06-002' })).toContain('not golfed');
  });

  test('V-B02-001 states the seven app scripts, the legacy names and where the logic lives', () => {
    const row = bodyOf({ id: 'V-B02-001' });

    for (const name of [
      'server:dev',
      'compile',
      'typecheck',
      'lint',
      'lint:fix',
      'test',
      'clean',
    ]) {
      expect(row).toContain(`\`${name}\``);
    }

    for (const legacy of ['dev', 'start', 'build', 'rebuild', 'preview', 'server:prod']) {
      expect(row).toContain(`\`${legacy}\``);
    }

    expect(row).toContain(
      '`bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0`',
    );
    expect(row).toContain(
      '`bun --config=.configs/linters/lint.toml lint --no-script --fix --rule=arrow-body-style:off`',
    );
    expect(row).toContain('`devz clean`');
    expect(row).toContain('bun .configs/builders/compile.ts');
    expect(row).toContain('vite build --config .configs/builders/vite.config.mts');
    expect(row).toContain('NODE_ENV=development bun run src/index.ts');
    expect(row).not.toContain('scripts/');
  });

  test('V-B02-001 also says what an app root holds and where every other config lives', () => {
    const row = bodyOf({ id: 'V-B02-001' });

    expect(row).toContain(
      'An app root holds only `.configs/`, `src/`, `package.json`, `tsconfig.json` and `.env.example`',
    );
    expect(row).not.toContain('components.json');
    expect(row).toContain('`.configs/{builders,linters,formatters}/`');
  });
});

describe('RuleSlots.read', () => {
  test('V-W02-001 offers on-user-word and read-only; only read-only carries settings', () => {
    const slots = RuleSlots.read();

    expect(Object.keys(slots)).toEqual(['V-W02-001']);
    expect(Object.keys(slots['V-W02-001'].options).sort()).toEqual(['on-user-word', 'read-only']);
    expect(slots['V-W02-001'].options['read-only'].settings).toBeDefined();
    expect(slots['V-W02-001'].options['on-user-word'].settings).toBeUndefined();
  });
});

test('every rule ID cited inside the base rules exists in the base, with its V- prefix', () => {
  const markdown = Object.values(RuleStore.read()).join('\n');
  const ids = new Set(RuleParser.parseIds({ markdown }));
  // Inline code holds examples of a project's bare IDs (`W-06`), never citations.
  const prose = markdown.replace(/`[^`]*`/g, '');
  const cited = [...prose.matchAll(/(?<![A-Z]-)\b(?:V-)?[WSPBC]-\d{2}\b/g)].map((match) => {
    return match[0];
  });

  expect(
    cited.filter((id) => {
      return !ids.has(id);
    }),
  ).toEqual([]);
});
