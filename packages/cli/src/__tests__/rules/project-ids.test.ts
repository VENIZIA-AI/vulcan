import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigConstants } from '../../config/common/constants.ts';
import { DoctorChecks, DoctorRunner } from '../../doctor/index.ts';
import { RuleConstants, RuleParser } from '../../rules/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

const PROJECT_ID = new RegExp(`^${RuleConstants.PROJECT_ID_SOURCE}$`);

afterAll(removeProjects);

const ruleOf = (opts: { id: string; topic?: string; aliases?: string[] }) => {
  const topic = opts.topic ?? 'design';
  const aliases = opts.aliases === undefined ? '' : `aliases: [${opts.aliases.join(', ')}]\n`;

  return {
    [`.agents/rules/code/${topic}/${opts.id}.md`]: `---\nid: ${opts.id}\n${aliases}title: Buttons\ndescription: Button colour of a toolbar\ngroup: code\ntopic: ${topic}\n---\n\n# Buttons\n\nA toolbar button has one colour.\n`,
  };
};

const projectOf = (opts: { rules: Record<string, string>; config?: string }): string => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': opts.config ?? 'export default {};\n',
      'package.json': '{ "name": "demo" }',
      'AGENTS.md': '# x\n',
      '.agents/rules/README.md': '# Rules\n',
      ...opts.rules,
    },
  });

  runCli({ args: ['project', 'sync'], cwd: root });

  return root;
};

const ruleErrors = async (opts: { root: string }): Promise<string[]> => {
  const violations = await DoctorRunner.runChecks({ root: opts.root });

  return violations
    .filter((violation) => {
      return violation.check === DoctorChecks.RULE_IDS;
    })
    .map((violation) => {
      return `${violation.file}: ${violation.message}`;
    });
};

describe('a project rule ID in the form C10-001', () => {
  test('the patterns read both project forms and never a V- ID as a project one', () => {
    for (const id of ['C10-001', 'C-19']) {
      expect(PROJECT_ID.test(id)).toBe(true);
      expect(ConfigConstants.RULE_ID_PATTERN.test(id)).toBe(true);
    }

    for (const id of ['V-C10-001', 'C1-001', 'C10-01']) {
      expect(PROJECT_ID.test(id)).toBe(false);
    }

    expect(RuleParser.parseIds({ markdown: '| C10-001 | x | y |' })).toEqual(['C10-001']);
    expect(RuleParser.parseBaseReferences({ markdown: '| C10-001 | x | y |' })).toEqual([]);
  });

  test('sync, the lookup and doctor read it, and the config follows the ID it had before', async () => {
    const root = projectOf({
      rules: ruleOf({ id: 'C10-001', aliases: ['C-19'] }),
      config: "export default { agent: { digest: { oftenDropped: ['C-19'] } } };\n",
    });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain(
      '- C10-001: A toolbar button has one colour.',
    );

    for (const args of [
      ['rules', 'get', 'C10-001'],
      ['rules', 'get', 'C-19'],
      ['rules', 'search', 'toolbar button colour'],
      ['rules', 'list', '--group', 'code', '--topic', 'design'],
    ]) {
      expect(runCli({ args, cwd: root }).stdout).toContain('"id":"C10-001"');
    }

    const errorsOfRules = await ruleErrors({ root });

    expect(errorsOfRules).toEqual([]);

    const warnings = await DoctorRunner.runWarnings({ root });

    expect(
      warnings
        .filter((warning) => {
          return warning.check === DoctorChecks.RULE_IDS;
        })
        .map((warning) => {
          return warning.message;
        }),
    ).toEqual(['digest.oftenDropped: C-19 is now C10-001 - write the new ID']);
  });
});

describe('a file under .agents/rules/ that no reader would see', () => {
  test('a name that is no project rule ID is an error; README.md is not', async () => {
    const root = projectOf({
      rules: {
        '.agents/rules/code/design/C-35-button-colour.md': '# x\n',
        '.agents/rules/code/design/V-C10-001.md': '# x\n',
        '.agents/rules/code/README.md': '# x\n',
        '.agents/rules/C10-002.txt': 'x\n',
      },
    });
    const errors = await ruleErrors({ root });

    expect(errors).toHaveLength(2);
    expect(errors[0]).toStartWith('.agents/rules/code/design/C-35-button-colour.md: ');
    expect(errors[1]).toStartWith('.agents/rules/code/design/V-C10-001.md: ');
    expect(errors[0]).toContain('<ID>.md');
  });

  test('one alias on two rules is an error', async () => {
    const root = projectOf({
      rules: {
        ...ruleOf({ id: 'C10-001', aliases: ['C-19'] }),
        ...ruleOf({ id: 'C10-002', aliases: ['C-19'] }),
      },
    });
    const errors = await ruleErrors({ root });

    expect(errors).toEqual([
      '.agents/rules/code/design/C10-002.md: its alias C-19 is also on .agents/rules/code/design/C10-001.md - keep it on one rule',
    ]);
  });

  test('an ID in two files, and an alias that is the ID of another rule, are errors', async () => {
    const root = projectOf({
      rules: {
        ...ruleOf({ id: 'C10-001' }),
        ...ruleOf({ id: 'C10-001', topic: 'other' }),
        ...ruleOf({ id: 'C10-002', aliases: ['C10-001'] }),
      },
    });
    const errors = await ruleErrors({ root });

    expect(errors).toEqual([
      '.agents/rules/code/design/C10-002.md: its alias C10-001 is the ID of another rule - remove the alias',
      '.agents/rules/code/other/C10-001.md: C10-001 is also in .agents/rules/code/design/C10-001.md - keep one file for each rule ID',
    ]);
  });
});
