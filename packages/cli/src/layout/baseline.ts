import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BunFormatter } from '@venizia/vulcan-okf';
import { z } from 'zod';
import { LayoutConstants, LayoutRules } from './common/index.ts';
import type { ILayoutFinding, TLayoutRule } from './common/index.ts';
import { TextValue } from '../common/text.ts';

const LayoutBaselineEntrySchema = z.strictObject({
  rule: z.custom<TLayoutRule>(
    (value) => {
      return LayoutRules.isValid(value);
    },
    {
      message: `one of ${LayoutRules.values().join(', ')}`,
    },
  ),
  path: z.string().min(1),
});

const LayoutBaselineSchema = z.array(LayoutBaselineEntrySchema);

export type TLayoutBaselineEntry = z.output<typeof LayoutBaselineEntrySchema>;

const keyOf = (opts: { entry: TLayoutBaselineEntry }): string => {
  return `${opts.entry.rule}\0${opts.entry.path}`;
};

/** The findings a project accepted when it adopted the layout check: `.configs/vulcan/layout/baseline.json`, a list of `{ rule, path }`. */
export class LayoutBaseline {
  /** Why nothing is read or written while a baseline is at the old path, with the command that moves it. */
  static movedError(opts: { root: string }): string | undefined {
    const { BASELINE_FILE: file, MOVED_BASELINE_FILE: old } = LayoutConstants;

    return existsSync(join(opts.root, old))
      ? `${old} is not read: the baseline is ${file}. Move it: mkdir -p ${dirname(file)} && mv ${old} ${file}`
      : undefined;
  }

  /** The entries of the baseline at `root`, none when there is no file, or why the file is not one. */
  static read(opts: { root: string }): { entries: TLayoutBaselineEntry[] } | { error: string } {
    const moved = LayoutBaseline.movedError(opts);

    if (moved !== undefined) {
      return { error: moved };
    }

    const file = join(opts.root, LayoutConstants.BASELINE_FILE);

    if (!existsSync(file)) {
      return { entries: [] };
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      return {
        error: `${LayoutConstants.BASELINE_FILE} is not JSON: ${TextValue.messageOf({ error })}`,
      };
    }

    const result = LayoutBaselineSchema.safeParse(parsed);

    return result.success
      ? { entries: result.data }
      : {
          error: `${LayoutConstants.BASELINE_FILE}: ${result.error.issues
            .map((issue) => {
              return `${issue.path.join('.')}: ${issue.message}`;
            })
            .join('; ')}`,
        };
  }

  /** Writes every finding as the baseline, sorted by path then rule, one entry per rule and path; returns how many. */
  static write(opts: { root: string; findings: ILayoutFinding[] }): number {
    return LayoutBaseline.save({
      root: opts.root,
      entries: opts.findings.map((finding) => {
        return { rule: finding.rule, path: finding.path };
      }),
    });
  }

  /** Writes the baseline without its `stale` entries and with nothing new in it; returns how many distinct entries it dropped and kept. */
  static prune(opts: {
    root: string;
    entries: TLayoutBaselineEntry[];
    stale: TLayoutBaselineEntry[];
  }): { dropped: number; kept: number } {
    const stale = new Set(
      opts.stale.map((entry) => {
        return keyOf({ entry });
      }),
    );
    const kept = LayoutBaseline.save({
      root: opts.root,
      entries: opts.entries.filter((entry) => {
        return !stale.has(keyOf({ entry }));
      }),
    });

    return { dropped: stale.size, kept };
  }

  private static save(opts: { root: string; entries: TLayoutBaselineEntry[] }): number {
    const entries = [
      ...new Map(
        opts.entries.map((entry) => {
          return [keyOf({ entry }), entry];
        }),
      ).values(),
    ].sort((left, right) => {
      return left.path.localeCompare(right.path) || left.rule.localeCompare(right.rule);
    });

    const file = join(opts.root, LayoutConstants.BASELINE_FILE);

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      BunFormatter.format({
        text: `${JSON.stringify(entries, null, 2)}\n`,
        file: LayoutConstants.BASELINE_FILE,
        root: opts.root,
      }),
    );

    return entries.length;
  }

  /** The findings the baseline does not hold (`open`), the ones it does (`accepted`), and its entries that match no finding (`stale`). */
  static split(opts: { findings: ILayoutFinding[]; entries: TLayoutBaselineEntry[] }): {
    open: ILayoutFinding[];
    accepted: ILayoutFinding[];
    stale: TLayoutBaselineEntry[];
  } {
    const listed = new Set(
      opts.entries.map((entry) => {
        return keyOf({ entry });
      }),
    );
    const found = new Set(
      opts.findings.map((entry) => {
        return keyOf({ entry });
      }),
    );

    return {
      open: opts.findings.filter((entry) => {
        return !listed.has(keyOf({ entry }));
      }),
      accepted: opts.findings.filter((entry) => {
        return listed.has(keyOf({ entry }));
      }),
      stale: opts.entries.filter((entry) => {
        return !found.has(keyOf({ entry }));
      }),
    };
  }
}
