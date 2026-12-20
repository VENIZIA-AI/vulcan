import { Glob } from 'bun';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';

const RULE_TARGET = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/;

const INCLUDE_LINE = /^\s*(?:-include|sinclude|include)\s+(.+?)\s*$/;

/** A rule with its prerequisites: `a b: c d | e`; a variable, a pattern or an assignment is not one. */
const RULE = /^([A-Za-z0-9][A-Za-z0-9_.-]*(?:\s+[A-Za-z0-9][A-Za-z0-9_.-]*)*)\s*:(?![:=])([^#]*)/;

const MAKE_COMMAND = /^(?:\$\(MAKE\)|\$\{MAKE\}|make)(?:\s+(.*))?$/;

const CONDITIONAL = /^\s*(?:ifeq|ifneq|ifdef|ifndef)\b/;

/** An option that points make at another Makefile or folder: what it would run is not in the Makefile read here. */
const REDIRECTS = new Set([
  '-C',
  '-f',
  '-I',
  '--directory',
  '--file',
  '--makefile',
  '--include-dir',
]);

/** An option whose next word is its argument, not a target. */
const TAKES_ARGUMENT = new Set(['-j', '-l', '-o', '-W', '--jobs', '--load-average']);

/** The recipe lines that run a command: a comment and an echo are not one. */
const COMMAND_PREFIX = /^[\s@+-]*/;

const NOT_A_COMMAND = /^(?:#|echo\b|printf\b)/;

/** How many levels of `include` and of targets `Makefile.reaches` follows; the visited sets stop a cycle before it. */
const MAX_DEPTH = 4;

interface IRule {
  prerequisites: string[];
  recipe: string[];
}

export class Makefile {
  /** Explicit rule targets: `name:` at column 0 - no recipes, assignments, specials or `$(...)` rules. */
  static parseMakeTargets(opts: { makefile: string }): string[] {
    return opts.makefile
      .split('\n')
      .map((line) => {
        return RULE_TARGET.exec(line)?.[1];
      })
      .filter((target): target is string => {
        return target !== undefined;
      });
  }

  /** The paths and globs an `include`, `-include` or `sinclude` line names; one built from a variable is skipped. */
  static parseMakeIncludes(opts: { makefile: string }): string[] {
    return opts.makefile
      .split('\n')
      .flatMap((line) => {
        return INCLUDE_LINE.exec(line)?.[1].split(/\s+/) ?? [];
      })
      .filter((path) => {
        return !path.includes('$(');
      });
  }

  /**
   * The targets a script or a recipe asks make for (`make -s a b` is `a` and `b`). A call that points make elsewhere (`-C`, `-f`),
   * or comes after a `cd`, names nothing: where it runs is not known, so it never counts as reaching a target.
   */
  static parseMakeCalls(opts: { text: string }): string[] {
    const targets: string[] = [];

    const makefileLines = opts.text.split('\n');

    for (const line of makefileLines) {
      let isMoved = false;

      const commandParts = line.replace(COMMAND_PREFIX, '').split(/&&|\|\||;|\|/);

      for (const part of commandParts) {
        const command = part.trim().replace(/^\(+/, '').replace(COMMAND_PREFIX, '');

        if (/^(?:cd|pushd)\b/.test(command)) {
          isMoved = true;

          continue;
        }

        const call = MAKE_COMMAND.exec(command);

        if (call === null || isMoved) {
          continue;
        }

        const words = (call[1] ?? '').split(/\s+/).filter((word) => {
          return word !== '';
        });

        if (
          words.some((word) => {
            return REDIRECTS.has(word) || /^--(?:directory|file|makefile)=/.test(word);
          })
        ) {
          continue;
        }

        targets.push(...Makefile.targetWords({ words }));
      }
    }

    return targets;
  }

  /** The words of a `make` call that name a target: not an option, an assignment, a quoted or expanded word, or the value of an option. */
  private static targetWords(opts: { words: string[] }): string[] {
    return opts.words.filter((word, index) => {
      const previous = opts.words[index - 1];

      if (word.startsWith('-') || word.includes('=') || /^['"$<>]/.test(word)) {
        return false;
      }

      return previous === undefined || !TAKES_ARGUMENT.has(previous);
    });
  }

  /** The Makefile make would read: `GNUmakefile`, else `makefile`, else `Makefile`. */
  private static entryOf(opts: { root: string }): string | undefined {
    return ['GNUmakefile', 'makefile', 'Makefile'].find((name) => {
      return existsSync(join(opts.root, name));
    });
  }

  /** The text of a file inside the project, or `undefined` when it is absent, unreadable or outside it. */
  private static textOf(opts: { root: string; file: string }): string | undefined {
    return Fallback.of({
      read: () => {
        const path = realpathSync(join(opts.root, opts.file));

        return path.startsWith(`${realpathSync(opts.root)}${sep}`)
          ? readFileSync(path, 'utf8')
          : undefined;
      },
      orElse: undefined,
    });
  }

  /** The rules of the Makefile and of the files it includes, by literal path or glob inside the project; read only, a rule inside a conditional is left out. */
  private static rulesOf(opts: { root: string }): Map<string, IRule> {
    const rules = new Map<string, IRule>();
    const seen = new Set<string>();

    const read = (at: { file: string; depth: number }): void => {
      if (seen.has(at.file) || at.depth > MAX_DEPTH) {
        return;
      }

      seen.add(at.file);

      const makefile = Makefile.textOf({ root: opts.root, file: at.file })
        ?.replace(/\r/g, '')
        .replace(/\\\n/g, ' ');

      if (makefile === undefined) {
        return;
      }

      let current: IRule[] = [];
      let nesting = 0;

      const makefileLines = makefile.split('\n');

      for (const line of makefileLines) {
        if (CONDITIONAL.test(line)) {
          nesting += 1;
        } else if (/^\s*endif\b/.test(line)) {
          nesting = Math.max(0, nesting - 1);
        }

        if (nesting > 0) {
          continue;
        }

        if (line.startsWith('\t')) {
          for (const rule of current) {
            rule.recipe.push(line);
          }

          continue;
        }

        const found = RULE.exec(line);

        if (found === null) {
          if (line.trim() !== '' && !line.trim().startsWith('#')) {
            current = [];
          }

          continue;
        }

        const names = (found[1] ?? '').split(/\s+/);
        const prerequisites = (found[2] ?? '').split(/[\s|]+/).filter((word) => {
          return word !== '';
        });

        current = names.map((target) => {
          const rule = rules.get(target) ?? { prerequisites: [], recipe: [] };

          rule.prerequisites.push(...prerequisites);
          rules.set(target, rule);

          return rule;
        });
      }

      const includePatterns = Makefile.parseMakeIncludes({ makefile });

      for (const include of includePatterns) {
        if (include.startsWith('/') || include.split('/').includes('..')) {
          continue;
        }

        const includedFiles = new Glob(include).scanSync({ cwd: opts.root, onlyFiles: true });

        for (const file of includedFiles) {
          read({ file, depth: at.depth + 1 });
        }
      }
    };

    const entry = Makefile.entryOf({ root: opts.root });

    if (entry !== undefined) {
      read({ file: entry, depth: 0 });
    }

    return rules;
  }

  /**
   * Whether make, asked for `targets`, runs a command that matches `needle`: the prerequisites of a target and the targets its recipe
   * calls (`make x`, `$(MAKE) x`) are followed, a few levels deep and never twice. Nothing is run; a target no rule names ends that
   * branch, and a comment or an echo is not a command.
   */
  static reaches(opts: { root: string; targets: string[]; needle: RegExp }): boolean {
    const rules = Makefile.rulesOf({ root: opts.root });
    const seen = new Set<string>();
    let level = opts.targets;

    for (let depth = 0; depth <= MAX_DEPTH && level.length > 0; depth++) {
      const next: string[] = [];

      for (const target of level) {
        const rule = rules.get(target);

        if (rule === undefined || seen.has(target)) {
          continue;
        }

        seen.add(target);

        const commands = rule.recipe.filter((line) => {
          return !NOT_A_COMMAND.test(line.replace(COMMAND_PREFIX, ''));
        });

        if (
          commands.some((line) => {
            return opts.needle.test(line);
          })
        ) {
          return true;
        }

        next.push(
          ...rule.prerequisites,
          ...Makefile.parseMakeCalls({ text: rule.recipe.join('\n') }),
        );
      }

      level = next;
    }

    return false;
  }
}
