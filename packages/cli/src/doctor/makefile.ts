import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Glob } from 'bun';

const RULE_TARGET = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/;

const INCLUDE_LINE = /^\s*(?:-include|sinclude|include)\s+(.+?)\s*$/;

/** A rule with its prerequisites: `a b: c d | e`; a variable, a pattern or an assignment is not one. */
const RULE = /^([A-Za-z0-9][A-Za-z0-9_.-]*(?:\s+[A-Za-z0-9][A-Za-z0-9_.-]*)*)\s*:(?![:=])([^#]*)/;

/** A call of make in a recipe or a script: `make x`, `$(MAKE) x`, `${MAKE} x`. */
const MAKE_CALL = /(?:^|[\s;&|(@-])(?:\$\(MAKE\)|\$\{MAKE\}|make)\s+([^;&|)#]*)/g;

/** How many `include` levels and how many `make` calls deep `Makefile.reaches` follows; a cycle is stopped by the visited set before either. */
const MAX_DEPTH = 4;

interface IRule {
  prerequisites: string[];
  recipe: string;
}

export class Makefile {
  /** Explicit rule targets: `name:` at column 0 - no recipes, assignments, specials or `$(...)` rules. */
  static parseMakeTargets(opts: { makefile: string }): string[] {
    return opts.makefile
      .split('\n')
      .map((line) => RULE_TARGET.exec(line)?.[1])
      .filter((target): target is string => target !== undefined);
  }

  /** The paths and globs an `include`, `-include` or `sinclude` line names; one built from a variable is skipped. */
  static parseMakeIncludes(opts: { makefile: string }): string[] {
    return opts.makefile
      .split('\n')
      .flatMap((line) => INCLUDE_LINE.exec(line)?.[1].split(/\s+/) ?? [])
      .filter((path) => !path.includes('$('));
  }

  /** The targets a script or a recipe line asks make for (`make -s a b` is `a` and `b`); an option and a variable assignment are not targets. */
  static parseMakeCalls(opts: { text: string }): string[] {
    return [...opts.text.matchAll(MAKE_CALL)].flatMap((call) =>
      (call[1] ?? '')
        .split(/\s+/)
        .filter((word) => word !== '' && !word.startsWith('-') && !word.includes('=')),
    );
  }

  /** The rules of `Makefile` (or `makefile`, `GNUmakefile`) and of the files it includes, by literal path or glob; read only. */
  private static rulesOf(opts: { root: string }): Map<string, IRule> {
    const rules = new Map<string, IRule>();

    const read = (at: { file: string; depth: number }): void => {
      const path = join(opts.root, at.file);

      if (!existsSync(path) || at.depth > MAX_DEPTH) {
        return;
      }

      const makefile = readFileSync(path, 'utf8');
      let current: IRule[] = [];

      for (const line of makefile.split('\n')) {
        if (line.startsWith('\t')) {
          for (const rule of current) {
            rule.recipe += `${line}\n`;
          }

          continue;
        }

        const found = RULE.exec(line);

        if (found !== null) {
          const prerequisites = (found[2] ?? '').split(/[\s|]+/).filter((word) => word !== '');

          current = (found[1] ?? '')
            .split(/\s+/)
            .map((target) => rules.get(target) ?? { prerequisites: [], recipe: '' });

          for (const [index, target] of (found[1] ?? '').split(/\s+/).entries()) {
            const rule = current[index];

            if (rule !== undefined) {
              rule.prerequisites.push(...prerequisites);
              rules.set(target, rule);
            }
          }
        } else if (line.trim() !== '' && !line.trim().startsWith('#')) {
          current = [];
        }
      }

      for (const include of Makefile.parseMakeIncludes({ makefile })) {
        for (const file of new Glob(include).scanSync({ cwd: opts.root })) {
          read({ file, depth: at.depth + 1 });
        }
      }
    };

    for (const name of ['Makefile', 'makefile', 'GNUmakefile']) {
      read({ file: name, depth: 0 });
    }

    return rules;
  }

  /**
   * Whether make, asked for `targets`, runs a recipe that matches `needle`: the prerequisites of a target and the targets its recipe
   * calls (`make x`, `$(MAKE) x`) are followed, a few levels deep and never twice. Nothing is run; a target no rule names ends that branch.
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

        if (opts.needle.test(rule.recipe)) {
          return true;
        }

        next.push(...rule.prerequisites, ...Makefile.parseMakeCalls({ text: rule.recipe }));
      }

      level = next;
    }

    return false;
  }
}
