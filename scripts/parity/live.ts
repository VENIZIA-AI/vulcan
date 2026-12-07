import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LiveCheck } from './live-check.ts';
import { LiveCommands, LiveModels } from './live-plan.ts';
import type { ILivePlan } from './live-plan.ts';
import { ParityAgents, ParityStatuses } from './rows.ts';
import type { IParityResult } from './rows.ts';
import { ParitySanitizer } from './sanitize.ts';
import { ParityScratch } from './scratch.ts';
import type { IParityProject } from './scratch.ts';

/** What one session printed, how long it took and what it cost where the agent says. */
export interface ILiveAnswer {
  code: number;
  text: string;
  costUsd: number | undefined;
  ms: number;
}

export type TLiveExec = (opts: { plan: ILivePlan }) => ILiveAnswer;

/** One live session per agent, in order, stopping at the first agent with a failed row. */
export class LiveRunner {
  /** The real session: the agent's own command, in the scratch project, with a time limit. */
  static readonly SPAWN: TLiveExec = ({ plan }) => {
    const started = Date.now();
    const run = Bun.spawnSync({
      cmd: plan.cmd,
      cwd: plan.cwd,
      env: plan.env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: LiveModels.TIMEOUT_MS,
    });
    const out = run.stdout.toString();

    return {
      code: run.exitCode ?? -1,
      ...LiveRunner.read({ agent: plan.agent, out, err: run.stderr.toString() }),
      ms: Date.now() - started,
    };
  };

  /** The text of the answer and the cost: Claude Code's `--output-format json` carries both; the others print the answer. */
  static read(opts: { agent: string; out: string; err: string }): {
    text: string;
    costUsd: number | undefined;
  } {
    if (opts.agent === ParityAgents.CLAUDE) {
      try {
        const parsed: unknown = JSON.parse(opts.out);

        if (typeof parsed === 'object' && parsed !== null) {
          const result = Object.entries(parsed).find(([name]) => name === 'result')?.[1];
          const cost = Object.entries(parsed).find(([name]) => name === 'total_cost_usd')?.[1];

          return {
            text: typeof result === 'string' ? result : opts.out,
            costUsd: typeof cost === 'number' ? cost : undefined,
          };
        }
        // eslint-disable-next-line @venizia/no-silent-catch -- output that is not JSON is the answer as printed
      } catch {
        return { text: opts.out + opts.err, costUsd: undefined };
      }
    }

    return { text: opts.out + opts.err, costUsd: undefined };
  }

  /** Runs the agents named, in order; the rows of one agent that has a failure end the run. */
  static run(opts: { project: IParityProject; agents?: readonly string[]; exec?: TLiveExec }): {
    results: IParityResult[];
    lines: string[];
  } {
    const { project } = opts;
    const exec = opts.exec ?? LiveRunner.SPAWN;
    const results: IParityResult[] = [];
    const lines: string[] = [];
    const logs = join(project.folder, 'live');

    mkdirSync(logs, { recursive: true });

    for (const agent of opts.agents ?? ParityAgents.RUNNABLE) {
      const plan = LiveCommands.of({ agent, project });
      const before = LiveCheck.before({ project });
      const answer = exec({ plan });

      // The raw log stays in the scratch folder; only the sanitized rows and numbers leave it.
      writeFileSync(join(logs, `${agent}.log`), answer.text);

      const rows = LiveCheck.rows({
        agent,
        output: answer.text,
        project,
        before,
        outside: plan.outside,
      });

      results.push(...rows);
      lines.push(
        ParitySanitizer.clean({
          text: `${agent}: exit ${answer.code}, ${Math.round(answer.ms / 1000)} s, cost ${answer.costUsd === undefined ? 'not reported by the agent' : `${answer.costUsd} USD`}, rows ${rows.map((row) => `${row.row} ${row.status}`).join(', ')}`,
          home: process.env.HOME ?? project.home,
          root: project.root,
        }),
      );

      if (rows.some((row) => row.status === ParityStatuses.FAIL)) {
        break;
      }
    }

    return { results, lines };
  }

  /** The replay's results with the live rows over them: a live row replaces the replay's row of the same number and agent. */
  static merge(opts: {
    replay: readonly IParityResult[];
    live: readonly IParityResult[];
  }): IParityResult[] {
    const replaced = (one: IParityResult): boolean =>
      opts.live.some((row) => row.row === one.row && row.agent === one.agent);

    return [...opts.replay.filter((one) => !replaced(one)), ...opts.live];
  }

  static scratchFor(opts: { repo: string; date: string }): IParityProject {
    return ParityScratch.create(opts);
  }
}
