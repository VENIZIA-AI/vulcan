import { OkfFrontmatter } from '@venizia/vulcan-okf';
import {
  accessSync,
  constants,
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { SkillFrontmatter } from '../skills/index.ts';
import { SyncLinks } from '../sync/index.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';

/**
 * Anthropic's skill-authoring rules (platform.claude.com, Agent Skills best practices), as checks:
 * the frontmatter limits, SKILL.md under 500 lines, a contents list in any file past 100 lines (an
 * agent may preview only the first lines), references one level deep from SKILL.md, and named
 * requirements for a skill that runs scripts.
 */
const NAME_PATTERN = /^[a-z0-9-]{1,64}$/;

const RESERVED_NAME = /claude|anthropic/;

const XML_TAG = /<\/?[a-zA-Z][^>]*>/;

const MAX_DESCRIPTION = 1024;

const MAX_BODY_LINES = 500;

const CONTENTS_AFTER_LINES = 100;

const CONTENTS_WITHIN_LINES = 30;

const CONTENTS_MARK = /^(\*\*Contents\*\*|#{2,3} Contents|<!-- okf:generated:contents start -->)/;

const MARKDOWN_LINK = /\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g;

const SCRIPT = /\.(js|mjs|ts|py|sh)$/;

const REQUIREMENTS = /^## (Requirements|Prerequisites)\b/m;

/** What a skills-tree entry is, read without throwing: a broken one says what is wrong with it. */
type TEntryState =
  | { state: 'directory' }
  | { state: 'file' }
  | { state: 'broken'; code: string; reason: string };

const BROKEN_REASONS: Record<string, string> = {
  ENOENT: 'a link to nothing',
  ELOOP: 'a link loop',
  ENOTDIR: 'a link to nothing',
  EACCES: 'not readable',
  EPERM: 'not readable',
};

/** The remedy that goes after the reason: a permission problem is fixed in place, the others by removing the entry. */
const ownRemedyOf = (opts: { code: string }): string => {
  return opts.code === 'EACCES' || opts.code === 'EPERM'
    ? 'fix its permissions, or remove it'
    : 'remove it';
};

class SkillEntry {
  /**
   * `statSync` follows a link, then a directory is listed and a file is checked for read access, so an
   * entry that a later read would throw on is reported here. The catch reads the error code, which no existence call
   * gives (ENOENT for a dangling link, ELOOP for a loop, EACCES for a permission); any other error is rethrown.
   */
  static stateOf(opts: { path: string }): TEntryState {
    try {
      if (statSync(opts.path).isDirectory()) {
        readdirSync(opts.path);

        return { state: 'directory' };
      }

      accessSync(opts.path, constants.R_OK);

      return { state: 'file' };
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      const reason = BROKEN_REASONS[code];

      if (reason === undefined) {
        throw error;
      }

      return { state: 'broken', code, reason };
    }
  }
}

const filesOf = (opts: {
  directory: string;
}): { files: string[]; broken: Array<{ path: string; code: string; reason: string }> } => {
  const files: string[] = [];
  const broken: Array<{ path: string; code: string; reason: string }> = [];

  const skillNames = readdirSync(opts.directory);

  for (const name of skillNames) {
    const path = join(opts.directory, name);
    const entry = SkillEntry.stateOf({ path });

    if (entry.state === 'broken') {
      broken.push({ path, code: entry.code, reason: entry.reason });
    } else if (entry.state === 'directory') {
      const inner = filesOf({ directory: path });

      files.push(...inner.files);
      broken.push(...inner.broken);
    } else {
      files.push(path);
    }
  }

  return { files, broken };
};

const lineCountOf = (opts: { text: string }): number => {
  return opts.text.replace(/\n$/, '').split('\n').length;
};

export class SkillLint {
  /** Every rule one skill directory breaks, each a message naming the file. */
  static lint(opts: { directory: string }): string[] {
    const skillFile = join(opts.directory, 'SKILL.md');

    if (!SkillLint.hasSkillFile({ directory: opts.directory })) {
      return ['SKILL.md is missing'];
    }

    const skillState = SkillEntry.stateOf({ path: skillFile });

    if (skillState.state === 'directory') {
      return ['SKILL.md is not a file: remove it'];
    }

    if (skillState.state === 'broken') {
      return [`SKILL.md: ${skillState.reason}: ${ownRemedyOf({ code: skillState.code })}`];
    }

    const problems: string[] = [];
    const text = readFileSync(skillFile, 'utf8');
    const frontmatter = SkillFrontmatter.frontmatterOf({ text });
    const { name, description } = frontmatter.data;

    // One file a project cannot parse is a finding about that file - the other checks still run.
    if (frontmatter.error !== undefined) {
      problems.push(`SKILL.md: ${frontmatter.error}`);
    } else if (typeof name !== 'string' || !NAME_PATTERN.test(name) || RESERVED_NAME.test(name)) {
      problems.push(
        `SKILL.md: name '${String(name)}' - at most 64 characters of a-z, 0-9 and hyphens, never 'claude' or 'anthropic'`,
      );
    }

    if (
      frontmatter.error === undefined &&
      (typeof description !== 'string' ||
        description.trim().length === 0 ||
        description.length > MAX_DESCRIPTION ||
        XML_TAG.test(description))
    ) {
      problems.push('SKILL.md: the description must be 1-1024 characters with no XML tags');
    }

    const { body } = OkfFrontmatter.split({ text });
    const bodyLines = lineCountOf({ text: body });

    if (bodyLines >= MAX_BODY_LINES) {
      problems.push(
        `SKILL.md: the body is ${bodyLines} lines - keep it under ${MAX_BODY_LINES}, move detail into reference files`,
      );
    }

    const { files: found, broken } = filesOf({ directory: opts.directory });
    const files = found.sort();

    const shown = (path: string): string => {
      return relative(opts.directory, path);
    };

    const brokenByPath = broken.sort((left, right) => {
      return left.path.localeCompare(right.path);
    });

    for (const entry of brokenByPath) {
      problems.push(`${shown(entry.path)}: ${entry.reason}: ${ownRemedyOf({ code: entry.code })}`);
    }

    const markdownFiles = files.filter((path) => {
      return path.endsWith('.md');
    });

    for (const file of markdownFiles) {
      const content = readFileSync(file, 'utf8');
      const count = lineCountOf({ text: content });
      const opening = content.split('\n').slice(0, CONTENTS_WITHIN_LINES);

      if (
        count > CONTENTS_AFTER_LINES &&
        !opening.some((line) => {
          return CONTENTS_MARK.test(line);
        })
      ) {
        problems.push(
          `${shown(file)}: ${count} lines and no contents list in its first ${CONTENTS_WITHIN_LINES} lines - an agent may read only the first lines`,
        );
      }

      if (file === skillFile) {
        continue;
      }

      const contentMatches = content.matchAll(MARKDOWN_LINK);

      for (const match of contentMatches) {
        const target = resolve(dirname(file), match[1]);

        if (target !== skillFile && target.startsWith(`${opts.directory}/`) && existsSync(target)) {
          problems.push(
            `${shown(file)} links ${shown(target)} - link every reference from SKILL.md, one level deep`,
          );
        }
      }
    }

    if (
      files.some((path) => {
        return SCRIPT.test(path);
      }) &&
      !REQUIREMENTS.test(text)
    ) {
      problems.push(
        'SKILL.md: the skill runs scripts and has no ## Requirements section - name what they need',
      );
    }

    return problems;
  }

  /**
   * What to do about a broken entry of `.agents/skills`: a dead link into the shipped skills is one `sync` made and
   * takes back (when this machine syncs that folder, which doctor cannot see, so the message says both); anything
   * else is the owner's to remove or fix.
   */
  private static skillsRemedyOf(opts: { root: string; path: string; code: string }): string {
    const isShipped =
      SyncLinks.isSymlink({ path: opts.path }) &&
      SyncLinks.isShippedSkillTarget({ root: opts.root, destination: readlinkSync(opts.path) });

    return isShipped
      ? 'run bun node_modules/.bin/vulcan project sync (it removes the links it made), or remove it'
      : ownRemedyOf({ code: opts.code });
  }

  /** `SKILL.md` is there, also as a link to nothing (which `existsSync` calls missing). */
  private static hasSkillFile(opts: { directory: string }): boolean {
    const path = join(opts.directory, 'SKILL.md');

    return existsSync(path) || SyncLinks.isSymlink({ path });
  }

  /** The project's own skills, linted; a nested one is reported - sync links flat skills only. */
  static check(opts: ICheckContext): IViolation[] {
    const skills = join(opts.root, '.agents', 'skills');

    if (!existsSync(skills)) {
      return [];
    }

    const root = SkillEntry.stateOf({ path: skills });

    if (root.state !== 'directory') {
      return [
        {
          check: DoctorChecks.SKILLS,
          file: '.agents/skills',
          message:
            root.state === 'broken'
              ? `.agents/skills is ${root.reason}: ${ownRemedyOf({ code: root.code })}`
              : '.agents/skills is a file, not a folder: remove it',
        },
      ];
    }

    return readdirSync(skills)
      .sort()
      .flatMap((name) => {
        const directory = join(skills, name);
        const file = `.agents/skills/${name}`;
        const entry = SkillEntry.stateOf({ path: directory });

        if (entry.state === 'broken') {
          return [
            {
              check: DoctorChecks.SKILLS,
              file,
              message: `${name} is ${entry.reason}: ${SkillLint.skillsRemedyOf({ root: opts.root, path: directory, code: entry.code })}`,
            },
          ];
        }

        if (entry.state === 'file') {
          return [];
        }

        if (!SkillLint.hasSkillFile({ directory })) {
          const inner = readdirSync(directory).find((child) => {
            return existsSync(join(directory, child, 'SKILL.md'));
          });

          return inner === undefined
            ? []
            : [
                {
                  check: DoctorChecks.SKILLS,
                  file,
                  message: `skills are flat - sync links .agents/skills/<name> only; move ${name}/${inner} up to .agents/skills/${inner}`,
                },
              ];
        }

        return SkillLint.lint({ directory }).map((message) => {
          return {
            check: DoctorChecks.SKILLS,
            file,
            message,
          };
        });
      });
  }
}
