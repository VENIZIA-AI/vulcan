import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { CodemodRunner } from '#src/common/codemod-runner';
import { AtlasGit } from '#src/common/constants';
import { TextValue } from '#src/common/text';
import { MigrateDirections } from './directions.ts';
import type { TStepDirection } from './directions.ts';
import { MIGRATION_NAME_PATTERN } from './schema.ts';
import type { IMigrationPlan, IMigrationResult, IMigrationStep } from './plan.ts';
import { MigrateReport } from './report.ts';

const DEVZ_TIMEOUT_MS = 10 * 60 * 1000;
const LIST_TIMEOUT_MS = 30_000;
const NOT_REVERSIBLE_EXIT = 2;
const NOT_REVERSIBLE_TEXT = 'not reversible';
const OUTPUT_LINES_MAX = 30;

class CodemodStatuses {
  static readonly RAN = 'ran';
  static readonly NOT_REVERSIBLE = 'not reversible';
  static readonly FAILED = 'failed';
  static readonly NOT_RUN = 'not run';
}

/**
 * The direction of a step. The plan is JSON from the running server, which may be older than this command and send no
 * direction on a step: then the step goes the way the plan does, as it always did.
 */
const directionOf = (opts: { step: IMigrationStep; plan: IMigrationPlan }): TStepDirection => {
  const given: TStepDirection | undefined = opts.step.direction;

  if (given !== undefined) {
    return given;
  }

  return opts.plan.direction === MigrateDirections.DOWNGRADE
    ? MigrateDirections.DOWNGRADE
    : MigrateDirections.UPGRADE;
};

/** One codemod run in the app: the command line, how it ended, the exit code and everything it printed. */
const codemodRunOf = (opts: {
  runner: { bin: string; name: string; words: string[] };
  codemod: string;
  direction: ICodemodOutcome['direction'];
  app: string;
}): {
  command: string;
  status: ICodemodOutcome['status'];
  exitCode: number | null;
  text: string;
} => {
  const args = [...opts.runner.words, opts.codemod, '.', '--write'];

  if (opts.direction === MigrateDirections.DOWNGRADE) {
    args.push('--reverse');
  }

  const ran = spawnSync(opts.runner.bin, args, {
    cwd: opts.app,
    encoding: 'utf8',
    timeout: DEVZ_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const text = `${ran.stdout ?? ''}${ran.stderr ?? ''}`;
  const isNotReversible = ran.status === NOT_REVERSIBLE_EXIT && text.includes(NOT_REVERSIBLE_TEXT);
  const command = [opts.runner.name, ...args].join(' ');

  if (ran.status === 0) {
    return { command, status: CodemodStatuses.RAN, exitCode: ran.status, text };
  }

  const status = isNotReversible ? CodemodStatuses.NOT_REVERSIBLE : CodemodStatuses.FAILED;

  return { command, status, exitCode: ran.status, text };
};

/**
 * What the installed runner offers (`<runner> --list`, 30 seconds at most): the codemods of `names` it lacks, each once,
 * or why it could not list (the exit code or signal and what it printed; a runner that dropped its codemods answers an
 * unknown command).
 */
const missingFrom = (opts: {
  runner: { bin: string; name: string; words: string[] };
  names: string[];
  app: string;
}): { missing: string[] } | { failed: string } => {
  const args = [...opts.runner.words, '--list'];
  const listed = spawnSync(opts.runner.bin, args, {
    cwd: opts.app,
    encoding: 'utf8',
    timeout: LIST_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });

  if (listed.status !== 0) {
    const ended =
      listed.status === null ? `signal ${listed.signal ?? 'none'}` : `exit ${listed.status}`;
    const printed =
      `${listed.stdout ?? ''}${listed.stderr ?? ''}${listed.error?.message ?? ''}`.trim();

    return {
      failed: `\`${[opts.runner.name, ...args].join(' ')}\` ended with ${ended}${printed === '' ? '' : `: ${printed.slice(0, 300)}`}`,
    };
  }

  const offered = listed.stdout.split('\n').map((line) => {
    return line.trim();
  });

  return {
    missing: [...new Set(opts.names)].filter((name) => {
      return !offered.includes(name);
    }),
  };
};

/** One step of the report: its heading, what to change, the data it carries, and a closing blank line. */
const stepSectionOf = (opts: { step: IMigrationStep }): string[] => {
  return [
    `#### ${opts.step.id}`,
    '',
    ...MigrateReport.changeLines({ change: opts.step.change }),
    ...(opts.step.data === undefined ? [] : ['', `Data: ${opts.step.data}`]),
    '',
  ];
};

/** A step of a plan is told apart by its item and its direction: a changed item is undone as it was, then applied as it is. */
const stepKeyOf = (opts: { step: IMigrationStep; plan: IMigrationPlan }): string => {
  return `${opts.step.entry}#${opts.step.id}#${directionOf(opts)}`;
};

interface ICodemodOutcome {
  codemod: string;
  direction: TStepDirection;
  steps: IMigrationStep[];
  status: string;
  output: string;
  /** What was run, as the source's runner words and the arguments: `<runner> <name> . --write`. */
  command: string;
}

/**
 * The first directory from `directory` whose `node_modules/.bin` holds `name` up to the app's git work tree root (a workspace
 * installs it at the root, not beside each app). Outside git only `directory` itself is searched: a
 * binary of an unrelated parent folder is never run.
 */
const holderOf = (opts: { directory: string; name: string }): string | undefined => {
  const toplevel = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: opts.directory,
    encoding: 'utf8',
    env: AtlasGit.buildEnvironment(),
  });
  const top = toplevel.status === 0 ? realpathSync(toplevel.stdout.trim()) : undefined;
  let directory = realpathSync(opts.directory);

  for (;;) {
    if (existsSync(CodemodRunner.binaryIn({ directory, name: opts.name }))) {
      return directory;
    }

    const parent = dirname(directory);

    if (top === undefined || directory === top || parent === directory) {
      return undefined;
    }

    directory = parent;
  }
};

/** Why the app's code may not be rewritten: no git to undo it, or changes of its own that a rewrite would mix with. */
const refusalOf = (opts: { app: string }): string | undefined => {
  const status = spawnSync('git', ['status', '--porcelain'], {
    cwd: opts.app,
    encoding: 'utf8',
    env: AtlasGit.buildEnvironment(),
  });

  if (status.status !== 0) {
    return `${opts.app} is not inside a git work tree, so a rewrite could not be undone; commit it under git, or pass --force`;
  }

  return status.stdout.trim().length > 0
    ? `${opts.app} has uncommitted changes; commit or stash them so the rewrite is a diff of its own, or pass --force`
    : undefined;
};

/** Whether the app is in a git work tree with nothing to commit: no unstaged, staged or untracked change that is not ignored. */
const isCleanTree = (opts: { app: string }): boolean => {
  const status = spawnSync('git', ['status', '--porcelain'], {
    cwd: opts.app,
    encoding: 'utf8',
    env: AtlasGit.buildEnvironment(),
  });

  return status.status === 0 && status.stdout.trim().length === 0;
};

/** Stages what a codemod wrote, so the next codemod, which refuses unsaved files, reads it as saved. */
const stageAll = (opts: { app: string }): boolean => {
  return (
    spawnSync('git', ['add', '-A'], {
      cwd: opts.app,
      encoding: 'utf8',
      env: AtlasGit.buildEnvironment(),
    }).status === 0
  );
};

const trimmed = (opts: { text: string }): string => {
  const lines = opts.text.trim().split('\n');

  return lines.length <= OUTPUT_LINES_MAX
    ? lines.join('\n')
    : [
        ...lines.slice(0, OUTPUT_LINES_MAX),
        `... ${lines.length - OUTPUT_LINES_MAX} more lines`,
      ].join('\n');
};

/** The codemods of a plan, each once per direction, in the order their first step applies: a rollback of a name is not its rewrite. */
const codemodsOf = (opts: {
  plan: IMigrationPlan;
}): { codemod: string; direction: TStepDirection; steps: IMigrationStep[] }[] => {
  const found: { codemod: string; direction: TStepDirection; steps: IMigrationStep[] }[] = [];

  for (const step of opts.plan.steps) {
    if (step.codemod === undefined) {
      continue;
    }

    const direction = directionOf({ step, plan: opts.plan });
    const known = found.find((entry) => {
      return entry.codemod === step.codemod && entry.direction === direction;
    });

    if (known === undefined) {
      found.push({ codemod: step.codemod, direction, steps: [step] });
    } else {
      known.steps.push(step);
    }
  }

  return found;
};

const reportOf = (opts: {
  result: IMigrationResult;
  outcomes: Record<string, ICodemodOutcome[]>;
  staged?: boolean;
}): string => {
  const lines = [`# Migration applied to ${opts.result.app}`, ''];

  if (opts.staged === true) {
    lines.push(
      'The codemods ran one after another, and what they wrote is staged (`git add -A`): review it with `git diff --staged`. The steps that stay manual come after it.',
      '',
    );
  }

  for (const plan of opts.result.plans) {
    const outcomes = opts.outcomes[plan.package] ?? [];
    const done = new Set(
      outcomes
        .filter((outcome) => {
          return outcome.status === CodemodStatuses.RAN;
        })
        .flatMap((outcome) => {
          return outcome.steps.map((step) => {
            return stepKeyOf({ step, plan });
          });
        }),
    );
    const manual = plan.steps.filter((step) => {
      return !done.has(stepKeyOf({ step, plan }));
    });

    lines.push(`## ${plan.package}: ${plan.from} to ${plan.to} (${plan.direction})`, '');

    if (outcomes.length === 0) {
      lines.push('No codemod is linked: nothing was rewritten.', '');
    }

    for (const outcome of outcomes) {
      lines.push(
        `${outcome.status === CodemodStatuses.RAN ? 'Ran' : `Did not run (${outcome.status}):`} \`${outcome.codemod}\`${outcome.direction === MigrateDirections.DOWNGRADE ? ' in reverse' : ''} for ${outcome.steps
          .map((step) => {
            return step.id;
          })
          .join(', ')}.`,
      );

      if (outcome.command.length > 0) {
        lines.push('', `Command: \`${outcome.command}\``);
      }

      if (outcome.output.length > 0) {
        lines.push('', '```text', trimmed({ text: outcome.output }), '```');
      }

      lines.push('');
    }

    // A codemod that exits 0 may only list places or leave some behind, so its step's text is still printed.
    if (done.size > 0) {
      lines.push('### After the codemod, check each place it listed', '');
    }

    const doneSteps = plan.steps.filter((entry) => {
      return done.has(stepKeyOf({ step: entry, plan }));
    });

    for (const step of doneSteps) {
      lines.push(...stepSectionOf({ step }));
    }

    if (manual.length > 0) {
      lines.push('### Still manual', '');

      for (const step of manual) {
        lines.push(...stepSectionOf({ step }));
      }
    }

    if (plan.unstructured.length > 0) {
      lines.push(
        '### Breaking changes without structured steps',
        '',
        ...plan.unstructured.map((entry) => {
          return `- \`${entry.id}\` (${entry.date}): ${entry.title}`;
        }),
        '',
      );
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
};

/**
 * The words that run a plan's codemods: the `knowledge.codemodCommand` of the source that serves its package, checked again
 * here (the plan reaches this process as JSON), else the default. A word that is not allowed throws.
 */
const runnerOf = (opts: { plan: IMigrationPlan }): string[] => {
  const words = CodemodRunner.wordsOf({
    value: opts.plan.codemodCommand,
    label: `the plan for ${opts.plan.package}`,
  });

  return words.length === 0 ? [...CodemodRunner.DEFAULT] : words;
};

/**
 * Runs the codemods a plan links, in plan order and once each, as `<runner> <name> . --write`
 * (`--reverse` for a rollback), the runner being the source project's `knowledge.codemodCommand` (default `devz codemod`), then prints the steps that stay manual. It rewrites nothing itself,
 * and it refuses an app git cannot undo unless `force`.
 */
export class MigrateApply {
  static run(opts: {
    result: IMigrationResult;
    force: boolean;
    out: (text: string) => void;
    err: (text: string) => void;
  }): number {
    const { result } = opts;
    const outcomes: Record<string, ICodemodOutcome[]> = {};

    // A source that was not served may hold steps this plan lacks: the rewrite waits for the whole plan, or for --force.
    if (result.notServed !== undefined && !opts.force) {
      opts.err(
        `vulcan migrate apply: ${result.notServed.message}; the plan may be incomplete, so nothing was run - serve the source and plan again, or pass --force\n`,
      );

      return 1;
    }

    const behind = result.plans.find((plan) => {
      return plan.behind !== undefined;
    });

    if (behind?.behind !== undefined && !opts.force) {
      opts.err(
        `vulcan migrate apply: ${behind.package}: ${behind.behind}; nothing was run - or pass --force\n`,
      );

      return 1;
    }

    // A plan whose folder state could not be read exactly may name the wrong steps, and a codemod rewrites the app.
    const degraded = result.plans.find((plan) => {
      return plan.degraded === true;
    });

    if (degraded !== undefined && !opts.force) {
      opts.err(
        `vulcan migrate apply: ${degraded.package}: the folder state could not be read exactly (${degraded.note ?? 'see the plan'}); the steps may be wrong, so nothing was run - or pass --force\n`,
      );

      return 1;
    }

    const planned = result.plans.map((plan) => {
      return { plan, codemods: codemodsOf({ plan }) };
    });

    if (
      planned.every((entry) => {
        return entry.codemods.length === 0;
      })
    ) {
      opts.out(reportOf({ result, outcomes }));

      return 0;
    }

    // A codemod name reaches a command line: a table that is not schema-checked is checked here, before anything runs.
    const badName = planned
      .flatMap((entry) => {
        return entry.codemods;
      })
      .find((entry) => {
        return !MIGRATION_NAME_PATTERN.test(entry.codemod);
      });

    if (badName !== undefined) {
      opts.err(
        `vulcan migrate apply: codemod name '${badName.codemod}' is not lower-case words joined by -; refusing to run it\n`,
      );

      return 1;
    }

    const refusal = opts.force ? undefined : refusalOf({ app: result.app });

    if (refusal !== undefined) {
      opts.err(`vulcan migrate apply: ${refusal}\n`);

      return 1;
    }

    const runners = new Map<IMigrationPlan, { bin: string; name: string; words: string[] }>();
    const missing: string[] = [];
    const refused: string[] = [];

    for (const { plan, codemods } of planned) {
      if (codemods.length === 0) {
        continue;
      }

      let words: string[];

      try {
        words = runnerOf({ plan });
      } catch (error) {
        opts.err(`vulcan migrate apply: ${TextValue.messageOf({ error })}; refusing to run it\n`);

        return 1;
      }

      const holder = holderOf({ directory: result.app, name: words[0] });

      if (holder === undefined) {
        missing.push(words[0]);

        continue;
      }

      const notRunnable = CodemodRunner.refusalOf({
        directory: holder,
        name: words[0],
        packages: plan.codemodPackages ?? [],
      });

      if (notRunnable === undefined) {
        runners.set(plan, {
          bin: CodemodRunner.binaryIn({ directory: holder, name: words[0] }),
          name: words[0],
          words: words.slice(1),
        });
      } else {
        refused.push(notRunnable);
      }
    }

    if (refused.length > 0) {
      opts.err(`vulcan migrate apply: ${refused.join('; ')}; the steps below stay manual\n`);
      opts.out(reportOf({ result, outcomes }));

      return 1;
    }

    if (missing.length > 0) {
      opts.err(
        `vulcan migrate apply: ${[...new Set(missing)].join(', ')} is not installed in ${result.app} or above it (the codemod runner of the source); the steps below stay manual\n`,
      );
      opts.out(reportOf({ result, outcomes }));

      return 1;
    }

    // The installed runner may have dropped codemods the plan links (a jump over the release that removed them): stop before anything is written.
    for (const { plan, codemods } of planned) {
      const runner = runners.get(plan);

      if (runner === undefined) {
        continue;
      }

      const listing = missingFrom({
        runner,
        names: codemods.map((entry) => {
          return entry.codemod;
        }),
        app: result.app,
      });
      const gone = 'missing' in listing ? listing.missing : [];

      if ('failed' in listing || gone.length > 0) {
        const cause =
          'failed' in listing
            ? `the installed ${runner.name} could not list its codemods (${listing.failed}), so ${plan.package} ${plan.from} to ${plan.to} cannot be checked against it`
            : `the installed ${runner.name} does not offer the codemod ${gone.join(', ')} that ${plan.package} ${plan.from} to ${plan.to} links`;

        opts.err(
          `vulcan migrate apply: ${cause}; nothing was written. If the runner dropped the codemods, install the last release of it that still has them, run them there, then go on to ${plan.to}; the steps below stay manual\n`,
        );
        opts.out(reportOf({ result, outcomes }));

        return 1;
      }
    }

    // Only a tree that was clean at the start is staged: staging a tree with changes of its own would sweep them in.
    const staging = isCleanTree({ app: result.app });
    let failed = false;
    let staged = false;

    for (const { plan, codemods } of planned) {
      outcomes[plan.package] = [];

      const runner = runners.get(plan);

      for (const { codemod, direction, steps } of codemods) {
        const outcome: ICodemodOutcome = {
          codemod,
          direction,
          steps,
          status: CodemodStatuses.NOT_RUN,
          output: '',
          command: '',
        };

        outcomes[plan.package].push(outcome);

        if (failed) {
          continue;
        }

        if (runner === undefined) {
          continue;
        }

        const ran = codemodRunOf({ runner, codemod, direction, app: result.app });

        outcome.command = ran.command;
        outcome.output = ran.status === CodemodStatuses.RAN ? ran.text.trim() : '';
        outcome.status = ran.status;

        // A tree that was clean is staged after each codemod; a failed `git add` stops the codemods after it.
        const isStaging = ran.status === CodemodStatuses.RAN && staging;
        const isStaged = isStaging && stageAll({ app: result.app });

        staged = staged || isStaged;

        if (isStaging && !isStaged) {
          failed = true;
          opts.err(
            `vulcan migrate apply: \`git add -A\` failed in ${result.app}; the codemods after ${codemod} were not run\n`,
          );
        }

        if (ran.status === CodemodStatuses.FAILED) {
          failed = true;
          opts.err(
            `vulcan migrate apply: codemod ${codemod} failed (exit ${ran.exitCode ?? 'none'}): ${ran.text.trim()}\n`,
          );
        }
      }
    }

    opts.out(reportOf({ result, outcomes, staged }));

    return failed ? 1 : 0;
  }
}
