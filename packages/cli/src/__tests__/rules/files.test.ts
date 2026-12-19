import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { RuleConstants, RuleStore } from '../../rules/index.ts';

const MAX_LINES = 100;

const MAX_WIDTH = 100;

const RULES_DIRECTORY = join(BASE_DIRECTORY, 'rules');

const RULE_FILES = readdirSync(RULES_DIRECTORY, { recursive: true, withFileTypes: true })
  .filter((entry) => {
    return entry.isFile() && /^V-[A-Z]\d{2}-\d{3}\.md$/.test(entry.name);
  })
  .map((entry) => {
    return join(entry.parentPath, entry.name);
  });

/** The lines of a file outside its code blocks: a code line that cannot be wrapped may run longer. */
const proseLines = (text: string): string[] => {
  let inCode = false;

  return text.split('\n').filter((line) => {
    if (line.startsWith('```')) {
      inCode = !inCode;

      return false;
    }

    return !inCode;
  });
};

describe('every rule ID follows its folder', () => {
  const rules = RuleStore.files();
  const parts = rules.map((rule) => {
    const [, letter, topic, order] = /^V-([A-Z])(\d{2})-(\d{3})$/.exec(rule.id) ?? [];

    return { rule, letter, topic: Number(topic), order: Number(order) };
  });

  test('the topic number of an ID is the place of its folder in the topic table', () => {
    for (const part of parts) {
      expect(RuleConstants.TOPICS_BY_LETTER[part.letter][part.topic], part.rule.id).toBe(
        part.rule.topic,
      );
    }
  });

  test('every folder of the table holds a rule, and the order in a topic counts from 001 with no gap', () => {
    const folders = Object.values(RuleConstants.TOPICS_BY_LETTER).flat();
    const used = new Set(
      rules.map((rule) => {
        return rule.topic;
      }),
    );
    const keys = [
      ...new Set(
        parts.map((part) => {
          return `${part.letter}${part.topic}`;
        }),
      ),
    ];

    expect(used).toEqual(new Set(folders));

    for (const key of keys) {
      const orders = parts
        .filter((part) => {
          return `${part.letter}${part.topic}` === key;
        })
        .map((part) => {
          return part.order;
        })
        .sort((left, right) => {
          return left - right;
        });

      expect(orders, key).toEqual(
        orders.map((_order, index) => {
          return index + 1;
        }),
      );
    }
  });
});

describe('every rule file reads like an OKF concept', () => {
  test('there is one file per rule', () => {
    expect(RULE_FILES).toHaveLength(RuleStore.files().length);
  });

  test.each(
    RULE_FILES.map((file) => {
      return [file.slice(RULES_DIRECTORY.length + 1), file];
    }),
  )('%s: at most 100 lines, prose wrapped at 100 characters', (_name, file) => {
    const text = readFileSync(file, 'utf8');

    expect(text.split('\n').length).toBeLessThanOrEqual(MAX_LINES);
    expect(
      proseLines(text).filter((line) => {
        return line.length > MAX_WIDTH;
      }),
    ).toEqual([]);
  });

  test('a title, a short statement, then Why, Right / wrong and How to check', () => {
    const rules = RuleStore.files();

    for (const rule of rules) {
      const text = readFileSync(
        join(RULES_DIRECTORY, rule.group, rule.topic, `${rule.id}.md`),
        'utf8',
      );
      const body = text
        .replace(/^---\n[\s\S]*?\n---\n/, '')
        .trim()
        .split('\n');
      const headings = body.filter((line) => {
        return line.startsWith('## ');
      });

      expect(body[0], rule.id).toBe(`# ${rule.title}`);
      expect(rule.sentence.length, rule.id).toBeGreaterThan(0);
      expect(rule.sentence.length, rule.id).toBeLessThanOrEqual(400);
      expect(headings, rule.id).toContain('## Why');
      expect(headings, rule.id).toContain('## Right / wrong');
      expect(headings.at(-1), rule.id).toBe('## How to check');
    }
  });
});
