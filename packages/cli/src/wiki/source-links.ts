import { OkfFrontmatter, VulcanError } from '@venizia/vulcan-okf';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { GitFiles } from '../common/git-files.ts';
import { LayoutFolder, LayoutKeys } from '../common/layout-folder.ts';
import type { ILayout } from '../common/layout-folder.ts';
import { TextValue } from '../common/text.ts';
import { WikiDefaults } from './constants.ts';

/**
 * Every source path the wiki and the knowledge bundle name must be tracked by git. Three kinds of
 * reference are read from each `.md` file: a `<repo>/blob/main/<path>` or `tree/main/<path>` GitHub link
 * (a link into another repository is never checked), a backticked path under a source root (checked
 * outside `skipProseUnder`, where a changelog may name history), and a knowledge concept's `resource:`
 * value (checked only under `.agents/knowledge`). `git ls-files` is the truth, not the disk: a
 * gitignored artifact is not on GitHub.
 */
const SOURCE_EXTENSIONS = ['ts', 'tsx', 'md', 'json', 'mjs', 'js', 'yaml', 'yml'];

const RESOURCE_LINE_PATTERN = /^resource:\s*(.+)$/;

const LINE_SUFFIX_PATTERN = /(:\d+|#L\d+)$/;

/**
 * The folders whose paths the check holds to git: where a project's source lives. With a `layout` they are the layout's
 * folders (backend, frontend, shared, other) and the folders every project has; without one, the list VULCAN's own
 * repository uses.
 */
export class SourceRoots {
  /** The folders every project has: its docs, its scripts and its agent files. */
  static readonly FIXED = ['docs/', 'scripts/', '.agents/'];
  /** What the check reads when the config has no layout. */
  static readonly DEFAULT = ['packages/', 'examples/', ...SourceRoots.FIXED];

  /** Each root ends with `/`. A layout folder the config would refuse is left out, and so is a repeat. */
  static of(opts: { layout?: ILayout }): string[] {
    const folders = LayoutKeys.ALL.flatMap((key) => {
      return LayoutFolder.valid({ value: opts.layout?.[key] });
    });

    if (folders.length === 0) {
      return SourceRoots.DEFAULT;
    }

    return [
      ...new Set([
        ...folders.map((folder) => {
          return `${folder}/`;
        }),
        ...SourceRoots.FIXED,
      ]),
    ];
  }

  /** A backticked path under a root. `{}` and `*` mark a template or a glob and `<>` a placeholder, never one real file. */
  static backtickPatternOf(opts: { roots: string[] }): RegExp {
    const roots = opts.roots
      .map((root) => {
        return TextValue.escapeLiteral({ text: root });
      })
      .join('|');

    return new RegExp(
      `\`((?:${roots})[^\`{}*<>]+?\\.(?:${SOURCE_EXTENSIONS.join('|')})(?::\\d+|#L\\d+)?)\``,
      'g',
    );
  }
}

export interface IMissingSourceLink {
  file: string;
  line: number;
  path: string;
}

interface ITrackedPaths {
  files: Set<string>;
  directories: Set<string>;
}

const loadTracked = (opts: { root: string }): ITrackedPaths => {
  const tracked = GitFiles.tracked({ root: opts.root });

  if ('error' in tracked) {
    throw VulcanError.of({ message: `git ls-files failed in ${opts.root}: ${tracked.error}` });
  }

  const files = new Set(tracked.files);
  const directories = new Set<string>();

  for (const file of files) {
    const segments = file.split('/');

    for (let depth = 1; depth < segments.length; depth += 1) {
      directories.add(segments.slice(0, depth).join('/'));
    }
  }

  return { files, directories };
};

const walkMarkdown = (opts: { directory: string }): string[] => {
  if (!existsSync(opts.directory)) {
    return [];
  }

  return readdirSync(opts.directory, { withFileTypes: true }).flatMap((entry) => {
    const full = join(opts.directory, entry.name);

    if (entry.isDirectory()) {
      return walkMarkdown({ directory: full });
    }

    return entry.isFile() && entry.name.endsWith('.md') ? [full] : [];
  });
};

const extractPaths = (opts: {
  text: string;
  repo: string;
  skipProse: boolean;
  pattern: RegExp;
}): string[] => {
  const github = new RegExp(
    `${TextValue.escapeLiteral({ text: opts.repo })}/(?:blob|tree)/main/([^\\s)\\]"'\`<>]+)`,
    'g',
  );
  const found = [...opts.text.matchAll(github)].map((match) => {
    return (match[1] ?? '').replace(LINE_SUFFIX_PATTERN, '');
  });

  if (opts.skipProse) {
    return found;
  }

  const prose = [...opts.text.matchAll(opts.pattern)].map((match) => {
    return (match[1] ?? '').replace(LINE_SUFFIX_PATTERN, '');
  });

  return [...found, ...prose];
};

/** The `resource:` line of a concept's frontmatter, or none when it has no tracked prefix. */
const extractResource = (opts: {
  text: string;
  roots: string[];
}): { line: number; path: string } | undefined => {
  const { roots } = opts;
  const block = OkfFrontmatter.split(opts).yaml?.split('\n') ?? [];

  const indexedBlockLines = block.entries();

  for (const [index, text] of indexedBlockLines) {
    const match = RESOURCE_LINE_PATTERN.exec(text);
    const value = match?.[1]
      ?.trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\/+$/, '');

    if (
      value !== undefined &&
      value !== '' &&
      roots.some((root) => {
        return value.startsWith(root);
      })
    ) {
      // the opening line of the block is line 1 of the file
      return { line: index + 2, path: value };
    }
  }

  return undefined;
};

export class SourceLinkCheck {
  /** Whether `path` is `directory` or a file below it: how the `--skip` lists of the wiki gates match. */
  static isUnder(opts: { path: string; directory: string }): boolean {
    return opts.path === opts.directory || opts.path.startsWith(`${opts.directory}/`);
  }

  /**
   * Walks the `.md` files under `directories` (paths relative to `root`) and reports every source path
   * that git does not track. `skipFiles` are generated pages that are never held to the gate. `roots` are the
   * folders a path must start with to be checked (`SourceRoots.of`); the default list when left out.
   */
  static check(opts: {
    root: string;
    repo: string;
    directories: string[];
    skipProseUnder: string[];
    skipFiles: string[];
    roots?: string[];
  }): { checked: number; missing: IMissingSourceLink[] } {
    const { root, repo, skipFiles, skipProseUnder } = opts;
    const roots =
      opts.roots === undefined || opts.roots.length === 0 ? SourceRoots.DEFAULT : opts.roots;
    const pattern = SourceRoots.backtickPatternOf({ roots });
    const tracked = loadTracked({ root });

    const exists = (path: string): boolean => {
      return tracked.files.has(path) || tracked.directories.has(path);
    };

    const missing: IMissingSourceLink[] = [];
    let checked = 0;

    for (const directory of opts.directories) {
      const markdownFiles = walkMarkdown({ directory: resolve(root, directory) });

      for (const file of markdownFiles) {
        const path = relative(root, file);

        if (
          skipFiles.some((skip) => {
            return SourceLinkCheck.isUnder({ path, directory: skip });
          })
        ) {
          continue;
        }

        const skipProse = skipProseUnder.some((skip) => {
          return SourceLinkCheck.isUnder({ path, directory: skip });
        });
        const content = readFileSync(file, 'utf8');
        const lines = content.split('\n');
        const resource = SourceLinkCheck.isUnder({
          path,
          directory: WikiDefaults.KNOWLEDGE_DIRECTORY,
        })
          ? extractResource({ text: content, roots })
          : undefined;

        const references = [
          ...(resource === undefined ? [] : [resource]),
          ...lines.flatMap((text, index) => {
            return extractPaths({ text, repo, skipProse, pattern }).map((found) => {
              return { line: index + 1, path: found };
            });
          }),
        ];

        checked += references.length;
        missing.push(
          ...references
            .filter((reference) => {
              return !exists(reference.path);
            })
            .map((reference) => {
              return { file: path, line: reference.line, path: reference.path };
            }),
        );
      }
    }

    missing.sort((left, right) => {
      return left.file.localeCompare(right.file) || left.line - right.line;
    });

    return { checked, missing };
  }
}
