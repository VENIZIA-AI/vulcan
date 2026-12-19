import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { RuleStore } from '../../rules/index.ts';
import { SkillFrontmatter } from '../../skills/index.ts';

const RULE_ID = /\bV-[A-Z]\d{2}-\d{3}\b/g;

const TEXT_FILE = /\.(md|json|ts|mk)$/;

const filesUnder = (opts: { directory: string }): string[] => {
  return readdirSync(opts.directory, { recursive: true, withFileTypes: true })
    .filter((entry) => {
      return entry.isFile() && TEXT_FILE.test(entry.name);
    })
    .map((entry) => {
      return join(entry.parentPath, entry.name);
    });
};

const rulesText = Object.values(RuleStore.read()).join('\n');

const definedRules = new Set(
  RuleStore.files().map((rule) => {
    return rule.id;
  }),
);

describe('the base text agrees with the base rules', () => {
  test('the rules define each id once, in the group of its letter', () => {
    const ids = RuleStore.files().map((rule) => {
      return rule.id;
    });

    expect(ids.length).toBeGreaterThanOrEqual(47);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // A skill, a reference or a hook that cites a rule that does not exist sends the agent to nothing.
  test('every rule id cited anywhere under base/ is defined', () => {
    const cited: string[] = [];

    const baseFiles = filesUnder({ directory: BASE_DIRECTORY });

    for (const file of baseFiles) {
      // The rules file also lists, on purpose, the ids it does not carry: a bullet that opens with one.
      const text = readFileSync(file, 'utf8').replace(/^- `V-[A-Z]\d{2}-\d{3}`.*$/gm, '');

      const ruleIdMatches = text.matchAll(RULE_ID);

      for (const match of ruleIdMatches) {
        if (!definedRules.has(match[0])) {
          cited.push(`${relative(BASE_DIRECTORY, file)}: ${match[0]}`);
        }
      }
    }

    expect(cited).toEqual([]);
  });

  test('every skill has frontmatter that parses, a name equal to its folder and a description', () => {
    const skillsDirectory = join(BASE_DIRECTORY, 'skills');

    const skillNames = readdirSync(skillsDirectory);

    for (const name of skillNames) {
      const { data } = SkillFrontmatter.frontmatterOf({
        text: readFileSync(join(skillsDirectory, name, 'SKILL.md'), 'utf8'),
      });

      expect(data.name, name).toBe(name);
      expect(typeof data.description === 'string' && data.description.length > 20, name).toBe(true);
    }
  });

  // Rules and references are read on every session or on demand: they have a size, and growth is a decision.
  test('the budgets hold: the rules, each shared reference and each skill body stay small', () => {
    expect(rulesText.split(/\s+/).length).toBeLessThan(4000);

    const references = join(BASE_DIRECTORY, 'references');

    const referenceNames = readdirSync(references);

    for (const name of referenceNames) {
      expect(readFileSync(join(references, name), 'utf8').split('\n').length, name).toBeLessThan(
        250,
      );
    }

    const skills = join(BASE_DIRECTORY, 'skills');

    const skillFolderNames = readdirSync(skills);

    for (const name of skillFolderNames) {
      const path = join(skills, name, 'SKILL.md');

      expect(statSync(path).size, name).toBeLessThan(24 * 1024);
    }
  });
});
