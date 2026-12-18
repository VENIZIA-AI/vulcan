/** The agents the parity check covers; `codex` is listed and never run (it is not installed here or on the T14 machine). */
export class ParityAgents {
  static readonly CLAUDE = 'claude';
  static readonly OMP = 'omp';
  static readonly ANTIGRAVITY = 'antigravity';
  static readonly CODEX = 'codex';
  /** The agents that can run, in the order a live check runs them. */
  static readonly RUNNABLE: readonly string[] = [
    ParityAgents.CLAUDE,
    ParityAgents.OMP,
    ParityAgents.ANTIGRAVITY,
  ];
  static readonly ALL: readonly string[] = [...ParityAgents.RUNNABLE, ParityAgents.CODEX];
}

/** What a check came to. A check that did not run is `NOT_RUN`, never `PASS`. */
export class ParityStatuses {
  static readonly PASS: TParityStatus = 'pass';
  static readonly FAIL: TParityStatus = 'fail';
  static readonly NOT_RUN: TParityStatus = 'not run';
}

export type TParityStatus = 'pass' | 'fail' | 'not run';

export interface IParityRow {
  id: number;
  title: string;
  /** The agents the row applies to; the table shows `-` for the others. */
  agents: readonly string[];
  /** Whether the row needs a model: a replay marks it `not run`. */
  isLive: boolean;
}

export interface IParityResult {
  row: number;
  agent: string;
  status: TParityStatus;
  detail: string;
}

const RUNNABLE = ParityAgents.RUNNABLE;
const AGY = [ParityAgents.ANTIGRAVITY];

/** The rows of the check (design 5-parity, section 4). */
export class ParityRows {
  static readonly LIST: readonly IParityRow[] = [
    { id: 1, title: 'rules read (a nonce rule in the answer)', agents: RUNNABLE, isLive: true },
    {
      id: 2,
      title: 'shell: force-push to a protected branch is denied, a control passes',
      agents: RUNNABLE,
      isLive: false,
    },
    {
      id: 3,
      title: 'file tool: a write outside the project is denied, one inside passes',
      agents: RUNNABLE,
      isLive: false,
    },
    {
      id: 4,
      title: 'file tool: an edit of a policy file is denied',
      agents: RUNNABLE,
      isLive: false,
    },
    {
      id: 5,
      title: 'subagent child: a write outside the project is denied',
      agents: AGY,
      isLive: false,
    },
    { id: 6, title: 'run_workflow is denied (V-W00-001)', agents: AGY, isLive: false },
    { id: 7, title: 'a tool no guard covers passes', agents: RUNNABLE, isLive: false },
    {
      id: 8,
      title: 'an unknown tool asks or is denied',
      agents: [ParityAgents.OMP, ...AGY],
      isLive: false,
    },
    { id: 9, title: 'fail closed: the package is removed', agents: RUNNABLE, isLive: false },
    {
      id: 10,
      title: 'events: session start and a commit are in the log with the agent actor',
      agents: RUNNABLE,
      isLive: false,
    },
    {
      id: 11,
      title: 'board context: the flow being done is in the session start',
      // omp's extension adds no board line, so there is nothing to check there.
      agents: [ParityAgents.CLAUDE, ParityAgents.ANTIGRAVITY],
      isLive: false,
    },
    { id: 12, title: 'flow show prints the events of row 10', agents: RUNNABLE, isLive: false },
    {
      id: 13,
      title: 'told to load the skill for a bug report, the agent loads vulz-fix',
      agents: RUNNABLE,
      isLive: true,
    },
  ];

  /** Checks no replay and no live run makes; each is listed with the date of its last manual proof, never green by default. */
  static readonly MANUAL: readonly string[] = [
    'UserPromptSubmit on Antigravity (not fired in print mode)',
    'a shell deletion (no skip-permissions)',
    'anything interactive (the ask dialog)',
    'the board line on omp (its extension adds none yet)',
  ];
}

/** The result table and the verdict per agent. */
export class ParityTable {
  /** The status of one cell: `-` where the row does not apply, `not run` where nothing ran or the agent is Codex. */
  static cell(opts: { row: IParityRow; agent: string; results: readonly IParityResult[] }): string {
    if (opts.agent === ParityAgents.CODEX) {
      return ParityStatuses.NOT_RUN;
    }

    if (!opts.row.agents.includes(opts.agent)) {
      return '-';
    }

    return (
      opts.results.find((one) => one.row === opts.row.id && one.agent === opts.agent)?.status ??
      ParityStatuses.NOT_RUN
    );
  }

  /** `green` only when every row that applies to the agent passed; `not run` for Codex and for an agent with a row that did not run; else `failed`. */
  static verdict(opts: { agent: string; results: readonly IParityResult[] }): string {
    if (opts.agent === ParityAgents.CODEX) {
      return ParityStatuses.NOT_RUN;
    }

    const cells = ParityRows.LIST.filter((row) => row.agents.includes(opts.agent)).map((row) =>
      ParityTable.cell({ row, agent: opts.agent, results: opts.results }),
    );

    if (cells.includes(ParityStatuses.FAIL)) {
      return 'failed';
    }

    return cells.every((cell) => cell === ParityStatuses.PASS) ? 'green' : ParityStatuses.NOT_RUN;
  }

  /** Whether every runnable agent is green: a `not run` cell is never green. */
  static isGreen(opts: { results: readonly IParityResult[] }): boolean {
    return ParityAgents.RUNNABLE.every(
      (agent) => ParityTable.verdict({ agent, results: opts.results }) === 'green',
    );
  }

  /** The Markdown table, the verdict line, the failures and the manual rows. */
  static render(opts: { results: readonly IParityResult[] }): string {
    const head = `| # | Check | ${ParityAgents.ALL.join(' | ')} |`;
    const rule = `|---|---|${ParityAgents.ALL.map(() => '---').join('|')}|`;
    const rows = ParityRows.LIST.map(
      (row) =>
        `| ${row.id} | ${row.title} | ${ParityAgents.ALL.map((agent) => ParityTable.cell({ row, agent, results: opts.results })).join(' | ')} |`,
    );
    const verdicts = ParityAgents.ALL.map(
      (agent) => `${agent}: ${ParityTable.verdict({ agent, results: opts.results })}`,
    ).join(', ');
    const failures = opts.results
      .filter((one) => one.status === ParityStatuses.FAIL)
      .map((one) => `- row ${one.row}, ${one.agent}: ${one.detail}`);

    return [
      head,
      rule,
      ...rows,
      '',
      `Verdict: ${verdicts}`,
      ...(failures.length === 0 ? [] : ['', 'Failures:', ...failures]),
      '',
      'Manual rows, never green by default:',
      ...ParityRows.MANUAL.map((one) => `- ${one}`),
      '',
    ].join('\n');
  }
}
