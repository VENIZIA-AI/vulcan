import { SkillSources } from '#src/common/constants';
import type { TSkillSource } from '#src/common/types';
import { CorpusFrontmatter } from '#src/corpus/frontmatter';
import { StderrLogger } from '@venizia/vulcan-okf';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SKILL_FILE = 'SKILL.md';

const SHIPPED_DIRECTORY = join('node_modules', '@venizia', 'vulcan', 'base', 'skills');

const PROJECT_DIRECTORY = join('.agents', 'skills');

const USE_WHEN = /\bUse when\s+/i;

const FALLBACK_MAX = 160;

/** The skill folders of `directory`; none when it is missing, a file or not readable (doctor reports the folder). */
const namesIn = (opts: { directory: string }): string[] => {
  try {
    return readdirSync(opts.directory, { withFileTypes: true })
      .filter((entry) => {
        return entry.isDirectory() && existsSync(join(opts.directory, entry.name, SKILL_FILE));
      })
      .map((entry) => {
        return entry.name;
      })
      .sort();
  } catch (error) {
    StderrLogger.get('namesIn').debug('a skills folder that cannot be listed | error: %s', error);

    return [];
  }
};

/** The description of `<directory>/<name>/SKILL.md`; empty when the file cannot be read or has none. */
const descriptionOf = (opts: { directory: string; name: string }): string => {
  try {
    const path = join(opts.directory, opts.name, SKILL_FILE);
    const { description } = CorpusFrontmatter.parse({
      text: readFileSync(path, 'utf8'),
      path,
    }).data;

    return typeof description === 'string' ? description : '';
  } catch (error) {
    StderrLogger.get('descriptionOf').debug(
      'a skill whose description cannot be read | error: %s',
      error,
    );

    return '';
  }
};

export class SkillCatalog {
  static readonly descriptionOf = descriptionOf;

  /** A trigger cut at its last comma or space within `max`, so a line never ends mid-word. */
  static shortened(opts: { text: string; max: number }): string {
    if (opts.text.length <= opts.max) {
      return opts.text;
    }

    const head = opts.text.slice(0, opts.max + 1);
    const comma = head.lastIndexOf(',');
    const space = head.lastIndexOf(' ');
    const at = comma > opts.max / 2 ? comma : space;

    return head.slice(0, at === -1 ? opts.max : at).replace(/[,;:\s]+$/, '');
  }

  /** What a skill is for: the "Use when" sentence of its description, else its first sentence. */
  static triggerOf(opts: { description: string }): { text: string; hasUseWhen: boolean } {
    const description = opts.description.trim().replace(/\s+/g, ' ');
    const found = USE_WHEN.exec(description);

    const sentenceOf = (text: string): string => {
      const end = text.search(/\.(\s|$)/);

      return (end === -1 ? text : text.slice(0, end)).trim();
    };

    if (found === null) {
      return { text: sentenceOf(description).slice(0, FALLBACK_MAX), hasUseWhen: false };
    }

    return { text: sentenceOf(description.slice(found.index + found[0].length)), hasUseWhen: true };
  }

  /**
   * The skills a project has, the set `vulcan project sync` links: the shipped ones of the installed vulcan,
   * then the project's own in `.agents/skills`, a project skill that shadows a shipped name left out.
   * Read from disk on every call, so an added, renamed or deleted skill needs no edit anywhere else.
   */
  static catalogOf(opts: { root: string }): ISkillEntry[] {
    const shippedDirectory = join(opts.root, SHIPPED_DIRECTORY);
    const projectDirectory = join(opts.root, PROJECT_DIRECTORY);
    const shipped = namesIn({ directory: shippedDirectory });
    const taken = new Set(shipped);

    return [
      ...shipped.map((name): ISkillEntry => {
        return {
          name,
          source: SkillSources.SHIPPED,
          description: descriptionOf({ directory: shippedDirectory, name }),
        };
      }),
      ...namesIn({ directory: projectDirectory })
        .filter((name) => {
          return !taken.has(name);
        })
        .map((name): ISkillEntry => {
          return {
            name,
            source: SkillSources.PROJECT,
            description: descriptionOf({ directory: projectDirectory, name }),
          };
        }),
    ].sort((left, right) => {
      return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
    });
  }
}

export interface ISkillEntry {
  name: string;
  source: TSkillSource;
  /** The description's own words; empty when the frontmatter cannot be read. */
  description: string;
}
