import type { TConstValue } from '../../common/index.ts';
import type {
  EventSources,
  AliasOutcomes,
  EventTypes,
  EventStatuses,
  FlowStates,
  GitActivities,
  TranscriptSides,
} from './constants.ts';

export type TEventType = TConstValue<typeof EventTypes>;
export type TAliasOutcome = TConstValue<typeof AliasOutcomes>;
/** One of the writers of an event line: `EventSources`. */
export type TEventSource = TConstValue<typeof EventSources>;
export type TEventStatus = TConstValue<typeof EventStatuses>;
export type TGitActivity = TConstValue<typeof GitActivities>;
export type TTranscriptSide = TConstValue<typeof TranscriptSides>;
export type TFlowState = TConstValue<typeof FlowStates>;

/** What a stated state means and does. */
export interface IFlowStateRule {
  meaning: string;
  /** Whether a commit or a pull request of the session may go on a flow in this state. */
  passesCommit: boolean;
  /** Whether the flow is over: the hooks stop writing to it and reminding of it. */
  isClosed: boolean;
}

/** The state of a flow as someone stated it: which, who, and when (ISO 8601). A later line repeats it unchanged. */
export interface IFlowSaid {
  state: TFlowState;
  by: string;
  at: string;
}

/** A text of a flow the command takes: its flag, its longest length, and whether an empty value clears it. */
export interface IFlowText {
  flag: string;
  max: number;
  clears: boolean;
}

/** A question about a flow of the log, given to what needs it: `FlowState.isOver` to the git guard, `isClosed` to the other hooks. */
export type TIsOver = (opts: { events: IEvent[]; flowId: string; key?: string }) => boolean;

/** One entry of a list on a flow line: a step or an acceptance check, and whether it is done. */
export interface IEventItem {
  text: string;
  done: boolean;
  /** Its number in the flow; a line of an earlier release has none. */
  n?: number;
}

/** The tokens of a `usage` line: four counts, the thinking part of the output when reported, the model that used them, and the subagent type when a subagent did. */
export interface IEventUsage {
  model: string;
  /** Only a subagent's tokens have one: its `agent_type`. */
  agent?: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** The part of `output` spent thinking; absent when the transcript did not say, which is not zero. */
  thinking?: number;
}

/** Where the meter stopped reading a transcript: the byte after the last whole line read, and the last message counted. */
export interface IEventMark {
  offset: number;
  message?: string;
}

/** One line of the log. Field order is the order on disk. */
export interface IEvent {
  id: string;
  /** ISO 8601, UTC. */
  ts: string;
  /** The project key; the logger sets it and every row of `vulz.db` has it. */
  project?: string;
  flowId?: string;
  actor: string;
  type: TEventType;
  summary: string;
  /** Only a `decision` has one. */
  status?: TEventStatus;
  ref?: string;
  /** Only a `flow` has one: the one-line reason the flow exists. */
  why?: string;
  /** Only a `flow` has one: what the flow is, what is done and what is left, in a few sentences. */
  context?: string;
  /** Only a `flow` has one: the next step and who does it. */
  next?: string;
  /** Only a `flow` has them: what is to be done, each step as done or not, restated in full on every line. */
  steps?: IEventItem[];
  /** Only a `flow` has them: the acceptance checks, as `steps`. */
  checks?: IEventItem[];
  /** Only a `flow` has one: the highest number a step or check of the flow was given. */
  used?: number;
  /** Only a `flow` has them: the apps or modules it touches. */
  apps?: string[];
  /** Only a `flow` has one: the day it is due, `YYYY-MM-DD`. */
  due?: string;
  /** Only a `flow` has one: its place in the work order, a positive whole number; `null` clears it, and a line without it keeps the earlier one. */
  order?: number | null;
  /** Only a `flow` has one: its stated state. The one with the newest `at` among a flow's lines holds. */
  said?: IFlowSaid;
  /** Only a `queue` has it: the flow ids in their work order. */
  queue?: string[];
  /** Only a `flow` has it: the steps and checks this line removed. Not repeated on later lines. */
  removed?: string[];
  /** Only a `session-start` the Claude Code hook wrote has one: the model of the session. */
  model?: string;
  /** Only a `usage` line has them: the tokens, and where the transcript was read to. */
  usage?: IEventUsage;
  mark?: IEventMark;
  /** Only a `needs-owner` the Claude Code hook wrote has one: the notification type that raised it. */
  notification?: string;
  /** Only a `flow` has one: the agent session that wrote it, so the tokens of that session can be put on its flow. */
  session?: string;
  source: string;
}

/** The manifest's `events` block, as `vulcan project sync` writes it. */
/** How much of the log is kept: rows are removed, oldest first, past any of these. */
export interface IEventLimits {
  maxBytes: number;
  maxAgeDays: number;
}

export interface IEventSettings {
  log: boolean;
  /** The limits the manifest sets; a missing one takes its default when the log is on. */
  maxSize?: string;
  maxAgeDays?: number;
}

/** What a hook payload says happened, before the actor, the flow and the id are added. */
export interface IHookEvent {
  type: TEventType;
  summary: string;
  ref?: string;
  /** The model of a `session-start` line. */
  model?: string;
  /** Text a flow id may be read from: the first line of a message. */
  flowText?: string;
}

export interface IEventRead {
  events: IEvent[];
  /** Lines that were not an event; a reader reports the count and goes on. */
  skipped: number;
}

/** A position retention keeps, with its project and the bytes of its line. */
export interface IKeptRow {
  seq: number;
  project: string;
  bytes: number;
}

/** What `RetentionKeeps` reads of a row: `at` and `state` are those of the statement a `flow` line carries. */
export interface IKeepRow extends IKeptRow {
  id: string;
  ts: string;
  type: string;
  flowId: string | null;
  at: string | null;
  state: string | null;
}
