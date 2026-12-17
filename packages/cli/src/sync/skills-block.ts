import { basename, dirname, join } from 'node:path';
import { SkillCatalog } from '@venizia/vulcan-atlas';
import { GeneratedBlock } from '../agents/generated-block.ts';
import { BASE_DIRECTORY } from '../common/index.ts';
import { SyncConstants, SyncLinks } from './common/index.ts';

/** A row past this is cut at a word, so the table AGENTS.md carries into every session stays short. */
const TRIGGER_MAX = 140;

const { start: SKILLS_BLOCK_START, end: SKILLS_BLOCK_END } = GeneratedBlock.markersOf({
  name: 'skills',
  origin: 'the skills',
});

export class SkillsBlock {
  /**
   * The table every agent reads to find a skill from the user's words: the skills sync links (the
   * shipped ones of this VULCAN and the project's own that shadow none), sorted by name, each with its
   * "Use when" text. A skill whose description cannot be read has no row; doctor reports it.
   */
  static render(opts: { root: string }): string {
    const shipped = SyncLinks.skillDirectoriesIn({
      directory: join(BASE_DIRECTORY, SyncConstants.SKILLS_DIRECTORY),
    });
    const names = new Set(
      shipped.map((path) => {
        return basename(path);
      }),
    );
    const own = SyncLinks.skillDirectoriesIn({
      directory: join(opts.root, '.agents', SyncConstants.SKILLS_DIRECTORY),
    }).filter((path) => {
      return !names.has(basename(path));
    });
    const rows = [...shipped, ...own]
      .map((path) => {
        return {
          name: basename(path),
          trigger: SkillCatalog.shortened({
            text: SkillCatalog.triggerOf({
              description: SkillCatalog.descriptionOf({
                directory: dirname(path),
                name: basename(path),
              }),
            }).text,
            max: TRIGGER_MAX,
          }).replaceAll('|', '\\|'),
        };
      })
      .filter((skill) => {
        return skill.trigger !== '';
      })
      .sort((left, right) => {
        return left.name < right.name ? -1 : 1;
      })
      .map((skill) => {
        return `| ${skill.trigger} | \`${skill.name}\` |`;
      });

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
