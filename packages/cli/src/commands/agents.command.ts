import { homedir } from 'node:os';
import { AgentConstants, AgentDetection, AgentSelection, AgentTable } from '../agents/index.ts';
import { ExitCodes } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { ConfigLoader } from '../config/index.ts';
import { SyncFlow } from './sync.command.ts';

const SUBCOMMANDS = ['list', 'add', 'remove', 'setup'];

const DRY_RUN_FLAG = '--dry-run';

const fail = (opts: { message: string }): number => {
  process.stderr.write(`vulcan agent: ${opts.message}\n`);

  return ExitCodes.FAILURE;
};

const detected = (opts: { root: string }): string[] => {
  return AgentDetection.detect({
    root: opts.root,
    home: process.env.HOME ?? homedir(),
    path: process.env.PATH ?? '',
  });
};

/** What this machine uses now: the stored choice or the config's suggestion; nothing when it never chose. */
const currentAgents = async (opts: {
  root: string;
}): Promise<{ ok: true; agents: string[]; chosen: boolean } | { ok: false; error: string }> => {
  const loaded = await ConfigLoader.load({ root: opts.root });

  if (!loaded.ok) {
    return { ok: false, error: loaded.error };
  }

  const resolved = AgentSelection.resolve({
    root: opts.root,
    flag: undefined,
    configAgents: loaded.config.agents,
    interactive: false,
    detected: [],
    ask: () => {
      return null;
    },
  });

  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }

  return resolved.source === 'default'
    ? { ok: true, agents: [], chosen: false }
    : { ok: true, agents: resolved.agents, chosen: true };
};

const runList = async (opts: { root: string }): Promise<number> => {
  const current = await currentAgents(opts);

  if (!current.ok) {
    return fail({ message: current.error });
  }

  const found = detected(opts);

  process.stdout.write(
    `chosen on this machine: ${current.chosen ? current.agents.join(', ') || AgentConstants.NONE : '(nothing yet)'}\n`,
  );
  process.stdout.write(`detected: ${found.length === 0 ? '(none)' : found.join(', ')}\n\n`);
  SyncFlow.printAgentTable();

  return ExitCodes.OK;
};

export const runAgentsCommand = async (opts: ICommandContext): Promise<number> => {
  const words = opts.args.filter((arg) => {
    return !arg.startsWith('--');
  });
  const dryRun = opts.args.includes(DRY_RUN_FLAG) ? [DRY_RUN_FLAG] : [];
  const [subcommand = 'list', value] = words;

  if (!SUBCOMMANDS.includes(subcommand)) {
    return fail({
      message: `unknown subcommand '${subcommand}' - one of: ${SUBCOMMANDS.join(', ')}`,
    });
  }

  if (subcommand === 'list') {
    return runList({ root: opts.cwd });
  }

  if (subcommand === 'setup') {
    if (process.stdin.isTTY !== true) {
      return fail({
        message: `setup asks questions and needs a terminal - without one use 'vulcan agent add|remove <ids>' or 'vulcan project sync ${AgentConstants.FLAG} <list>'`,
      });
    }

    return SyncFlow.run({ cwd: opts.cwd, args: [AgentConstants.FLAG, ...dryRun] });
  }

  if (value === undefined) {
    return fail({
      message: `${subcommand} needs the agents to ${subcommand} (${AgentConstants.EXAMPLE_LIST})`,
    });
  }

  const parsed = AgentSelection.parseList({ value });

  if (!parsed.ok) {
    return fail({ message: parsed.error.replace(/^vulcan project sync: /, '') });
  }

  if (parsed.agents.length === 0) {
    return fail({ message: `${subcommand} needs agents, not '${AgentConstants.NONE}'` });
  }

  const current = await currentAgents({ root: opts.cwd });

  if (!current.ok) {
    return fail({ message: current.error });
  }

  const known = AgentTable.agentIds();
  const already = parsed.agents.filter((id) => {
    return current.agents.includes(id);
  });
  const absent = parsed.agents.filter((id) => {
    return !current.agents.includes(id);
  });
  const touched = subcommand === 'add' ? absent : already;
  const skipped = subcommand === 'add' ? already : absent;

  if (skipped.length > 0) {
    process.stderr.write(
      `vulcan agent: ${subcommand === 'add' ? 'already chosen' : 'not chosen'}: ${skipped.join(', ')}\n`,
    );
  }

  if (touched.length === 0) {
    return ExitCodes.OK;
  }

  const next = known.filter((id) => {
    return subcommand === 'add'
      ? [...current.agents, ...touched].includes(id)
      : current.agents.includes(id) && !touched.includes(id);
  });

  return SyncFlow.run({
    cwd: opts.cwd,
    args: [
      AgentConstants.FLAG,
      next.length === 0 ? AgentConstants.NONE : next.join(','),
      ...dryRun,
    ],
    cleanup: subcommand === 'remove' ? touched : [],
  });
};
