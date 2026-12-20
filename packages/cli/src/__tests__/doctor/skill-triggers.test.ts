import { afterAll, describe, expect, test } from 'bun:test';
import { ProjectLayout } from '../../common/index.ts';
import { Bunfig } from '../../create/bunfig.ts';
import { DoctorRunner } from '../../doctor/index.ts';
import { ProjectScaffold } from '../../init/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { SocketWarning } from './socket-warning.helper.ts';

afterAll(removeProjects);

const CONFIG =
  "export default { project: { name: 'acme' }, agent: { rules: { 'V-W02-001': 'read-only' } } };\n";

const skill = (opts: { name: string; description: string }): string => {
  return `---\nname: ${opts.name}\ndescription: ${opts.description}\n---\n\n# ${opts.name}\n`;
};

const project = (opts: { description: string }) => {
  const root = createProject({
    files: {
      'bunfig.toml': Bunfig.render(),
      [ProjectLayout.FORMAT_CONFIG]: ProjectScaffold.renderTemplate({
        template: 'fmt.toml',
        name: 'acme',
      }),
      ...Object.fromEntries(
        ProjectLayout.LOCAL_LAYOUT.map((entry) => {
          return [`.agents/local/${entry.name}/.gitkeep`, ''];
        }),
      ),
      '.agents/tmp/.gitkeep': '',
      '.configs/vulcan.config.mts': CONFIG,
      '.agents/skills/acme-odd/SKILL.md': skill({
        name: 'acme-odd',
        description: opts.description,
      }),
    },
  });

  return root;
};

describe('doctor warns about a skill with no "Use when" part', () => {
  test('a warning on the skill file, saying atlas cannot tell when to load it', async () => {
    const result = await DoctorRunner.runWarnings({
      root: project({ description: 'Does an odd thing.' }),
    });
    const warnings = SocketWarning.without({
      warnings: result,
    });

    expect(warnings).toEqual([
      {
        check: 'skills',
        file: '.agents/skills/acme-odd/SKILL.md',
        message:
          '\'acme-odd\' has no "Use when" part in its description - atlas cannot say when to load it',
      },
    ]);
  });

  test('a skill with one is not named', async () => {
    const result = await DoctorRunner.runWarnings({
      root: project({ description: 'Does an odd thing. Use when the user asks for odd things.' }),
    });
    const warnings = SocketWarning.without({
      warnings: result,
    });

    expect(warnings).toEqual([]);
  });
});
