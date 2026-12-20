/** What happened, in the words of the board page. The event log's own types are mapped to these. */
export class FlowActions {
  static readonly REQUEST = 'request';
  static readonly DECISION = 'decision';
  static readonly ASSIGN = 'assign';
  static readonly NOTE = 'note';
  static readonly DESIGN = 'design';
  static readonly COMMIT = 'commit';
  static readonly PR = 'pr';
  static readonly CI = 'ci';
  static readonly REVIEW = 'review';
  static readonly FIX = 'fix';
  static readonly MERGE = 'merge';
  static readonly RELEASE = 'release';
  static readonly HANDOFF = 'handoff';
  static readonly MSG = 'msg';
  /** The line that names a flow: its summary is the title. */
  static readonly FLOW = 'flow';
  /** What the harness does around the work: a session starting or ending, a subagent stopping, a prompt waiting. */
  static readonly AGENT = 'agent';
}

/** How an event came out; `pass` and `fail` are for CI and reviews. */
export class FlowOutcomes {
  static readonly PASS = 'pass';
  static readonly FAIL = 'fail';
  static readonly DONE = 'done';
  static readonly BLOCKED = 'blocked';
  static readonly PARKED = 'parked';
  static readonly DROPPED = 'dropped';
  static readonly CLOSED = 'closed';
  static readonly OPEN = 'open';
}

/** The code hosts a folded flow line can come from: GitHub or GitLab. */
export class FlowSources {
  static readonly GITHUB = 'github';
  static readonly GITLAB = 'gitlab';
  /** The sources that are a code host: their lines carry people and bots that are no agent of the project. */
  static readonly HOSTS = new Set<string>([this.GITHUB, this.GITLAB]);
}

/** The owner's answer to a flow, as the page says it. */
export class FlowDecisionChoices {
  static readonly APPROVE = 'approve';
  static readonly LATER = 'later';
  static readonly REJECT = 'reject';
}

/** Whether an agent is at work. */
export class FlowAgentStates {
  static readonly WORKING = 'working';
  static readonly IDLE = 'idle';
}

/** What the fold and the page share: the names it gives a line that has no flow or no agent, and the spans it counts in. */
export class FlowFoldConstants {
  /** What the hook that wrote a session line is called on a card, by the source of the line. */
  static readonly HARNESSES = new Map<string, string>([
    ['claude-hook', 'Claude Code'],
    ['omp-hook', 'omp'],
    ['antigravity-hook', 'Antigravity'],
  ]);

  static readonly CI_ACTOR = 'CI';
  /** A quiet spell this long ends a stretch of work: the next line starts a new one. */
  static readonly ACTIVE_GAP_MS = 30 * 60 * 1000;
  static readonly UNSORTED = 'Unsorted';
  static readonly DEFAULT_DAYS = 7;
  static readonly HOUR_MS = 60 * 60 * 1000;
  static readonly DAY_MS = 24 * FlowFoldConstants.HOUR_MS;
  /** A `needs-owner` line whose whole summary is one of these is the harness waiting, not a person asking. */
  static readonly HARNESS_ASKS = new Set<string>([
    'idle_prompt',
    'permission_prompt',
    'elicitation_dialog',
  ]);

  /** Actions that mean someone did work on the flow, for the holder. */
  static readonly WORK_ACTIONS = [
    FlowActions.ASSIGN,
    FlowActions.DESIGN,
    FlowActions.COMMIT,
    FlowActions.PR,
    FlowActions.FIX,
    FlowActions.NOTE,
  ];

  /** A later line of one of these actions answers an ask when no decision does. */
  static readonly PROGRESS_ACTIONS = [
    FlowActions.COMMIT,
    FlowActions.PR,
    FlowActions.FIX,
    FlowActions.MERGE,
    FlowActions.RELEASE,
    FlowActions.HANDOFF,
  ];
}
