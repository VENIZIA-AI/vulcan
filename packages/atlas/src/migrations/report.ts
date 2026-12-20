import { MigrateDirections } from './directions.ts';
import { MigrateTargets } from './plan.ts';
import type { IMigrationPlan, IMigrationResult, IMigrationStep } from './plan.ts';
import { TouchReaches } from './scan.ts';
import type { IMigrationTouch, TTouchReach } from './scan.ts';
import type { TMigrationDirection } from './schema.ts';

const ofReach = (opts: { touches: IMigrationTouch[]; reach: TTouchReach }): IMigrationTouch[] => {
  return opts.touches.filter((touch) => {
    return touch.reach === opts.reach;
  });
};

/** Places the app's own code reaches: a name used, or a module imported. A re-export is not one. */
const isReached = (opts: { step: IMigrationStep }): boolean => {
  return opts.step.touches.some((touch) => {
    return touch.reach !== TouchReaches.REEXPORT;
  });
};

const isReexportOnly = (opts: { step: IMigrationStep }): boolean => {
  return opts.step.touches.length > 0 && !isReached(opts);
};

/** Where the app passes a module on with `export *`: one line per export line, naming the symbols it carries. */
const reexportLines = (opts: { touches: IMigrationTouch[] }): string[] => {
  const byPlace = new Map<string, string[]>();

  for (const touch of opts.touches) {
    const place = `${touch.file}:${touch.line}`;

    byPlace.set(place, [...(byPlace.get(place) ?? []), touch.symbol]);
  }

  return [...byPlace.entries()].map(([place, symbols]) => {
    return `- ${place} (${symbols.join(', ')})`;
  });
};

/** A module symbol is imported by many files and the import is not what breaks: a count, and the files only on request. */
const moduleLines = (opts: { touches: IMigrationTouch[]; verbose: boolean }): string[] => {
  const symbols = [
    ...new Set(
      opts.touches.map((touch) => {
        return touch.symbol;
      }),
    ),
  ];

  return symbols.flatMap((symbol) => {
    const files = opts.touches.filter((touch) => {
      return touch.symbol === symbol;
    });
    const count = `${files.length} ${files.length === 1 ? 'place imports' : 'places import'}`;

    return opts.verbose
      ? [
          `${count} \`${symbol}\`:`,
          ...files.map((touch) => {
            return `- ${touch.file}:${touch.line}`;
          }),
        ]
      : [
          `${count} \`${symbol}\`. The import itself is not what breaks: act on the steps below. List the places with \`--verbose\`.`,
        ];
  });
};

const changeOf = (opts: { change: TMigrationDirection }): string[] => {
  const { change } = opts;
  const steps =
    'steps' in change
      ? change.steps.map((step, index) => {
          return `${index + 1}. ${step}`;
        })
      : [];

  if (!('before' in change)) {
    return steps;
  }

  return [
    'Before:',
    '',
    '```ts',
    change.before,
    '```',
    '',
    'After:',
    '',
    '```ts',
    change.after,
    '```',
    ...(steps.length === 0 ? [] : ['', ...steps]),
  ];
};

const stepOf = (opts: { step: IMigrationStep; verbose: boolean; isMixed: boolean }): string[] => {
  const { step } = opts;
  // A plan that undoes some items and applies others says which each step is; a changed item is both, in two steps.
  const label =
    opts.isMixed || step.changed === true
      ? `${step.direction === MigrateDirections.DOWNGRADE ? 'Undo' : 'Apply'}${step.changed === true ? ' (the item changed between the two versions)' : ''}. `
      : '';
  const lines = [
    `### ${step.id}${label === '' ? '' : ` (${step.direction})`}`,
    '',
    `${label}From \`${step.entry}\` (${step.date}). Symbols: ${step.symbols
      .map((symbol) => {
        return `\`${symbol}\``;
      })
      .join(', ')}.`,
    '',
  ];

  const named = ofReach({ touches: step.touches, reach: TouchReaches.NAME });
  const modules = ofReach({ touches: step.touches, reach: TouchReaches.MODULE });
  const reexports = ofReach({ touches: step.touches, reach: TouchReaches.REEXPORT });

  if (step.touches.length === 0) {
    lines.push('No mention found.');
  }

  if (named.length > 0) {
    lines.push(
      'Mentions in your code (places that name a changed symbol; check each):',
      ...named.map((touch) => {
        return `- ${touch.file}:${touch.line} (${touch.symbol})`;
      }),
    );
  }

  if (modules.length > 0) {
    lines.push(
      ...(named.length > 0 ? [''] : []),
      ...moduleLines({ touches: modules, verbose: opts.verbose }),
    );
  }

  if (reexports.length > 0) {
    lines.push(
      ...(named.length + modules.length > 0 ? [''] : []),
      'Re-exported by your code (your consumers may be hit; your own code needs no change):',
      ...reexportLines({ touches: reexports }),
    );
  }

  if (step.guide !== undefined) {
    lines.push('', `Guide: ${step.guide}`);
  }

  lines.push('', ...changeOf({ change: step.change }));

  if (step.data !== undefined) {
    lines.push('', `Data: ${step.data}`);
  }

  if (step.codemod !== undefined) {
    lines.push('', `Codemod: \`${step.codemod}\``);
  }

  lines.push('');

  return lines;
};

const behindOf = (opts: { plan: IMigrationPlan }): string[] => {
  return opts.plan.behind === undefined ? [] : [`Warning: ${opts.plan.behind}`, ''];
};

const countOf = (opts: { count: number; one: string; many: string }): string => {
  return `${opts.count} ${opts.count === 1 ? opts.one : opts.many}`;
};

const planOf = (opts: { plan: IMigrationPlan; verbose: boolean }): string[] => {
  const { plan } = opts;
  const heading = `## ${plan.package}: ${plan.from} to ${plan.to}`;

  if (plan.direction === MigrateDirections.NONE) {
    return [
      heading,
      '',
      ...behindOf({ plan }),
      `The app already runs ${plan.to}: nothing to migrate.`,
      '',
    ];
  }

  const isMixed =
    new Set(
      plan.steps.map((step) => {
        return step.direction;
      }),
    ).size > 1;
  const touched = plan.steps.filter((step) => {
    return isReached({ step });
  });
  const rest = plan.steps.filter((step) => {
    return !isReached({ step });
  });
  const reexported = rest.filter((step) => {
    return isReexportOnly({ step });
  }).length;
  const source =
    plan.target === MigrateTargets.RELEASE_TABLE
      ? ' The target version comes from the atlas release table, not the registry.'
      : '';
  const lines = [heading, ''];

  lines.push(...behindOf({ plan }));

  if (plan.degraded === true) {
    lines.push(
      'Warning: the folder state of this plan could not be read exactly, so its steps may be wrong; `apply` runs none of them without --force.',
      '',
    );
  }

  if (plan.note !== undefined) {
    lines.push(`Note: ${plan.note}`, '');
  }

  if (plan.apply !== undefined) {
    const runner =
      plan.codemodCommand === undefined
        ? ''
        : ` (it runs \`${plan.codemodCommand.join(' ')} <name> . --write\`)`;

    lines.push(`Run the codemods: \`${plan.apply}\`${runner}`, '');
  }

  const article = plan.direction === MigrateDirections.UPGRADE ? 'An' : 'A';

  if (plan.entries === 0) {
    // An empty window is the one answer that must not read as a clean one.
    lines.push(
      `${article} ${plan.direction}: No changelog entry falls between ${plan.from} and ${plan.to} in the release table. That proves nothing about the move: check that the package's source was indexed with its changelog (\`vulcan atlas releases\`).${source}`,
      '',
    );
  } else {
    const unchecked =
      plan.unstructured.length === 0
        ? ''
        : `; ${countOf({ count: plan.unstructured.length, one: 'breaking entry has', many: 'breaking entries have' })} no structured steps, so the scan could not check ${plan.unstructured.length === 1 ? 'it' : 'them'}`;

    lines.push(
      `${article} ${plan.direction}: ${countOf({ count: plan.entries, one: 'changelog entry', many: 'changelog entries' })} in the window; ${countOf({ count: plan.steps.length, one: 'structured step', many: 'structured steps' })}, ${touched.length} with mentions in your code (places that name a changed symbol; check each)${reexported === 0 ? '' : `, ${reexported} only re-exported`}${unchecked}.${source}`,
      '',
      ...touched.flatMap((step) => {
        return stepOf({ step, verbose: opts.verbose, isMixed });
      }),
    );
  }

  if (rest.length > 0) {
    lines.push(
      '### No mention found',
      '',
      ...rest.flatMap((step) => {
        return stepOf({ step, verbose: opts.verbose, isMixed });
      }),
    );
  }

  if (plan.unstructured.length > 0) {
    lines.push(
      '### Breaking changes without structured steps',
      '',
      'Read each with the atlas `get` tool:',
      '',
      ...plan.unstructured.map((entry) => {
        return `- \`${entry.id}\` (${entry.date}): ${entry.title}`;
      }),
      '',
    );
  }

  if (plan.unreadable.length > 0) {
    lines.push(`Not read (${plan.unreadable.length}): ${plan.unreadable.join(', ')}`, '');
  }

  if (plan.scanNote !== undefined) {
    lines.push(plan.scanNote, '');
  }

  return lines;
};

/** What the server said about a source it could not serve: first, so a plan from the other sources never reads as complete. */
const warningOf = (opts: { result: IMigrationResult }): string[] => {
  return opts.result.notServed === undefined
    ? []
    : [`Warning: ${opts.result.notServed.message}`, ''];
};

export class MigrateReport {
  /** One direction of an item as Markdown lines: numbered steps, or the before and after code. */
  static changeLines(opts: { change: TMigrationDirection }): string[] {
    return changeOf(opts);
  }

  /**
   * The plans as Markdown: what reaches the app first, the rest after, then the entries with no structured steps.
   * `verbose` lists the places that import a module symbol; otherwise they are a count.
   */
  static markdown(opts: { result: IMigrationResult; verbose?: boolean }): string {
    const verbose = opts.verbose ?? false;
    const lines = [
      `# Migration plan for ${opts.result.app}`,
      '',
      ...warningOf({ result: opts.result }),
      'Mentions are places that name a changed symbol, found by static imports of the package in `.ts`, `.tsx`, `.js` and similar files; `require()` calls and destructured namespaces are not scanned.',
      '',
      ...opts.result.plans.flatMap((plan) => {
        return planOf({ plan, verbose });
      }),
    ];

    if (opts.result.unserved.length > 0) {
      lines.push(`Not served by any atlas source: ${opts.result.unserved.join(', ')}.`, '');
    }

    for (const skipped of opts.result.skipped) {
      lines.push(`Skipped ${skipped.package}: ${skipped.reason}`, '');
    }

    return `${lines.join('\n').trimEnd()}\n`;
  }
}
