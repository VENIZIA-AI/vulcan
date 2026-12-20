import type { TConstValue } from '../../common/index.ts';
import type { IEventItem, IFlowSaid, TFlowState } from '../common/index.ts';
import type { FlowAgentStates, FlowDecisionChoices } from './constants.ts';

/** The owner's answer to a flow, as the page says it. */
export type TFlowDecisionChoice = TConstValue<typeof FlowDecisionChoices>;

/** What an agent is doing, as the fold reads it from its lines. */
export type TFlowAgentState = TConstValue<typeof FlowAgentStates>;

/** The pull or merge request a flow line points at. */
export interface IFlowRef {
  repo?: string;
  pr?: number;
  /** The commit a pull request's branch points to, as its code host says it. */
  head?: string;
}

/** One line of a flow, in the shape the page draws. */
export interface IFlowEvent {
  id: string;
  /** `Unsorted` for a line with no flow. */
  flowId: string;
  ts: string;
  action: string;
  actor: string;
  to?: string;
  /** A message the actor got, not sent (`msg-received`). */
  incoming?: boolean;
  /** Who sent a message the actor got, from a `from:<name>` ref. */
  from?: string;
  status?: string;
  /** What a decision decided: `approve`, `park` or `reject`. */
  choice?: string;
  needsOwner?: boolean;
  /** Agent plumbing: kept in the data, hidden by the page until "show all events". It never moves a flow. */
  plumbing?: boolean;
  /** This line names the flow: its summary is the title. */
  isTitle?: boolean;
  /** Only a title line has one: why the flow exists. */
  why?: string;
  /** Only a title line has them: what the flow is and what is left, and the next step. */
  context?: string;
  next?: string;
  /** Which attempt this is: the nth run of one check, the nth review round. */
  attempt?: number;
  /** The check a CI line is about. */
  check?: string;
  ref?: IFlowRef;
  link?: string;
  /** Only a title line has them: the lists, the due day and the tracker id the flow line gave. */
  steps?: TFlowItem[];
  checks?: TFlowItem[];
  apps?: string[];
  due?: string;
  /** Its place in the work order, from the flow line; `null` clears it. */
  order?: number | null;
  /** Only a title line has one: the state it states, or repeats. */
  said?: IFlowSaid;
  tracker?: string;
  summary: string;
  source: string;
}

/** One step or acceptance check of a flow, and whether it is done: the same thing the event log carries. */
export type TFlowItem = IEventItem;

/** The tokens of one agent or one model: four counts, and the thinking part of the output where lines report it. */
export interface IFlowTokenRow {
  name: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** The thinking tokens of the lines that report them; absent when none does. */
  thinking?: number;
  /** The output of those same lines, what `thinking` is a part of. */
  thinkingOf?: number;
}

/** The tokens of a flow, from the `usage` lines of the log: the totals, and the split by agent and by model. */
export interface IFlowTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  thinking?: number;
  thinkingOf?: number;
  agents: IFlowTokenRow[];
  models: IFlowTokenRow[];
}

/** One flow as the fold makes it from its lines: its state, holder, steps, checks and lines. */
export interface IFoldedFlow {
  id: string;
  title: string;
  /** The title came from a `flow` line; a flow without one shows the words of its pull request or its first line, with no marker. */
  named: boolean;
  /** Why the flow exists, from the newest `flow` line that has one. */
  why?: string;
  /** What the flow is, what is done and what is left; from the same line as the title. */
  context?: string;
  /** The next step and who does it; from the same line as the title. */
  next?: string;
  /** The steps, the acceptance checks, the apps, the due day and the tracker id, from the same line as the title: the line lists them in full. */
  steps?: TFlowItem[];
  checks?: TFlowItem[];
  apps?: string[];
  due?: string;
  /** Its number in the work order: only a flow to do or being done has one. */
  order?: number;
  /** Where it stands in the work order, 0 first; absent once the flow is over. */
  place?: number;
  tracker?: string;
  repo?: string;
  state: TFlowState;
  /** Who has it now. */
  holder: string;
  /** The flow is over: its stated state says so, or, with none stated, the rules of the lines do. */
  closed: boolean;
  /** The stated state, with who stated it and when; absent when `state` is read from the lines of the flow. */
  said?: IFlowSaid;
  /** The newest line that counts, and the ask that is waiting, by id. */
  lastId: string;
  askId?: string;
  ciRuns: number;
  reviewRounds: number;
  /** The tokens the flow's sessions and subagents used; absent when none were recorded. */
  tokens?: IFlowTokens;
  events: IFlowEvent[];
}

/** A decision the owner was asked for, and how it was answered. */
export interface IFlowDecision {
  choice: TFlowDecisionChoice;
  at: string;
}

/** What the page shows of one agent. */
export interface IFlowAgent {
  name: string;
  state: TFlowAgentState;
  current: string;
  since: string;
  checkedAt: string;
  /** What the session start said of the session: the model, and the harness that wrote it. Never made up. */
  model?: string;
  harness?: string;
  /** The newest line of the agent of any kind (a message sent or got, a flow line, a commit, a usage line, a subagent stop). */
  latest?: IFlowActivity;
}

/** One line of an agent as its card tells it: the log's type of line, its time and words, and the other end of a message. */
export interface IFlowActivity {
  /** The id of the log line. */
  id: string;
  type: string;
  ts: string;
  summary: string;
  flowId?: string;
  /** Who a sent message went to, or who a received one came from. */
  peer?: string;
}

/** Per agent, the sessions told to look the rules up (`shown`), those of them that did (`read`), and every session that read them (`readers`). */
export interface IRulesShare {
  agent: string;
  shown: number;
  read: number;
  readers: number;
}
