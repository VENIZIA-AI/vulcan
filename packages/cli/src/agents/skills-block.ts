import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SkillCatalog } from '@venizia/vulcan-atlas';
import { BASE_DIRECTORY } from '../common/index.ts';
import { SkillFrontmatter } from '../skills/index.ts';
import { GeneratedBlock } from './generated-block.ts';

const SKILL_FILE = 'SKILL.md';

const { start: SKILLS_BLOCK_START, end: SKILLS_BLOCK_END } = GeneratedBlock.markersOf({
  name: 'skills',
  origin: 'the skills',
});

const skillNamesIn = (opts: { directory: string }): string[] =>
  existsSync(opts.directory)
    ? readdirSync(opts.directory, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() && existsSync(join(opts.directory, entry.name, SKILL_FILE)),
        )
        .map((entry) => entry.name)
    : [];

const triggerIn = (opts: { directory: string; name: string }): string => {
  const { description } = SkillFrontmatter.frontmatterOf({
    text: readFileSync(join(opts.directory, opts.name, SKILL_FILE), 'utf8'),
  }).data;

  return typeof description === 'string'
    ? SkillCatalog.triggerOf({ description }).text.replaceAll('|', '\\|')
    : '';
};

export class SkillsBlock {
  /**
   * The table every agent reads to find a skill from the user's words: the skills sync links (the
   * shipped ones of this VULCAN, then the project's own that shadow none), each with its "Use when" text.
   */
  static render(opts: { root: string }): string {
    const shippedDirectory = join(BASE_DIRECTORY, 'skills');
    const projectDirectory = join(opts.root, '.agents', 'skills');
    const shipped = skillNamesIn({ directory: shippedDirectory });
    const rows = [
      ...shipped.map((name) => ({ name, directory: shippedDirectory })),
      ...skillNamesIn({ directory: projectDirectory })
        .filter((name) => !shipped.includes(name))
        .map((name) => ({ name, directory: projectDirectory })),
    ]
      .map((skill) => ({ name: skill.name, trigger: triggerIn(skill) }))
      .filter((skill) => skill.trigger !== '')
      .sort((left, right) => (left.name < right.name ? -1 : 1))
      .map((skill) => `| ${skill.trigger} | \`${skill.name}\` |`);

    return [
      SKILLS_BLOCK_START,
      '## Skills',
      '',
      'Load the matching skill before you answer, even when the user does not name it.',
      '',
      '| When the user asks or you are about to | Load |',
      '|---|---|',
      ...rows,
      SKILLS_BLOCK_END,
      '',
    ].join('\n');
  }

  /** Puts the block into AGENTS.md; see `GeneratedBlock.merge`. */
  static merge(opts: { text: string; block: string }): { changed: boolean; text: string } {
    return GeneratedBlock.merge({ ...opts, name: 'skills' });
  }
}
