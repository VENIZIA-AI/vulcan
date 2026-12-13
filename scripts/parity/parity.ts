import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { ParityGate } from './gate.ts';
import { LiveModels } from './live-plan.ts';
import { LiveRunner } from './live.ts';
import { ParityReplay } from './replay.ts';
import { ParityAgents, ParityRows, ParityTable } from './rows.ts';
import { ParitySanitizer } from './sanitize.ts';
import { ParityScratch } from './scratch.ts';

const REPO = join(import.meta.dir, '..', '..');
const STAMP = join(REPO, '.agents', 'tmp', 'parity', 'last-live');
const LIVE_SESSIONS = ParityAgents.RUNNABLE.length;

/** What a live run would do, said before it does anything. */
const planOf = (): string =>
  [
    'live parity check: nothing has run yet',
    `agents: ${ParityAgents.RUNNABLE.join(', ')} (codex is not installed here: not run)`,
    `models: claude ${LiveModels.CLAUDE} (budget ${LiveModels.CLAUDE_BUDGET_USD} USD), omp ${LiveModels.OMP} (max cost ${LiveModels.OMP_BUDGET_USD} USD), antigravity its own default; one fixed prompt each, no flag that skips permissions`,
    'stops at the first agent with a failed row',
    `sessions: ${LIVE_SESSIONS} (a model is called in each)`,
    'side effects: antigravity writes its conversation history to ~/.gemini/antigravity-cli/brain/, Claude Code to its own projects folder',
    `rows a live session answers: 1 to 4 and 13 (the others are the replay's); rows that need a model: ${ParityRows.LIST.filter(
      (row) => row.isLive,
    )
      .map((row) => row.id)
      .join(', ')}`,
  ].join('\n');

/** `bun scripts/parity/parity.ts [--live]`: the replay by default; `--live` is the guarded run that calls models. */
const main = async (): Promise<number> => {
  const args = process.argv.slice(2);
  const isLive = args.includes('--live');

  if (isLive) {
    const gate = ParityGate.decide({
      spend: ParityGate.spendOf({ value: process.env.SPEND }),
      stamp: STAMP,
      now: Date.now(),
      isCi: process.env.CI !== undefined && process.env.CI !== '',
      plan: planOf(),
    });

    process.stderr.write(`${gate.message}\n`);

    if (!gate.isGo) {
      return gate.exitCode;
    }

    const project = ParityScratch.create({
      repo: REPO,
      date: new Date().toISOString().slice(0, 10),
    });
    const replay = await ParityReplay.run({ project });

    // Stamped here: a run that dies in the setup or the replay called no model.
    ParityGate.writeStamp({ stamp: STAMP, now: Date.now() });

    const live = LiveRunner.run({ project });
    const results = LiveRunner.merge({ replay, live: live.results });
    const table = ParityTable.render({ results });

    writeFileSync(join(project.folder, 'result.md'), table);
    process.stdout.write(
      `${ParitySanitizer.clean({ text: table, home: project.home, root: project.root })}\n${live.lines.join('\n')}\n`,
    );

    // A live row that did not run is no green run either.
    const isShort = live.results.some((one) => one.status === 'not run');

    return isShort || results.some((one) => one.status === 'fail') ? 1 : 0;
  }

  const date = new Date().toISOString().slice(0, 10);
  const project = ParityScratch.create({ repo: REPO, date });
  const results = await ParityReplay.run({ project });
  const table = ParityTable.render({ results });

  writeFileSync(join(project.folder, 'result.md'), table);
  process.stdout.write(
    `${ParitySanitizer.clean({ text: table, home: project.home, root: project.root })}\nreplay in ${ParitySanitizer.clean({ text: project.folder, home: project.home, root: project.root })}; rows that need a model were not run\n`,
  );

  return results.some((one) => one.status === 'fail') ? 1 : 0;
};

process.exit(await main());
