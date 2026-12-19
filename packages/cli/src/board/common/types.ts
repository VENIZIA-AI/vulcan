import type { TConstValue } from '../../common/index.ts';
import type {
  IFlowAgent,
  IFlowDecision,
  IFoldedFlow,
  IRulesShare,
} from '../../events/fold/types.ts';
import type {
  AutoStartOutcomes,
  BoardRoutes,
  BoardPortStates,
  BoardStates,
  BoardStopReplies,
  ProviderTypes,
} from './constants.ts';

/** A state the board groups flows by. */
export type TBoardState = TConstValue<typeof BoardStates>;

/** The code host the board reads: GitHub or GitLab. */
export type TProviderType = TConstValue<typeof ProviderTypes>;

/** What `tick` did, for a test and for the note the hook prints. */
export type TAutoStart = TConstValue<typeof AutoStartOutcomes>;

/** How a running board answered a request to stop. */
export type TBoardStopReply = TConstValue<typeof BoardStopReplies>;

/** What answers on the board's port: one of `BoardPortStates`. */
export type TBoardPortState = TConstValue<typeof BoardPortStates>;

/** The code host the board reads, with the host name GitLab is asked at. */
export interface IBoardProvider {
  type: TProviderType;
  host: string;
}

/** A route of `vulcan board serve`: the page, the event stream or stop. */
export type TBoardRoute = TConstValue<typeof BoardRoutes>;

/** Everything the board page shows: the folded flows, the decisions, the agents and the project's names. */
export interface IBoardData {
  /** The name on the page: `board.title`, else `<project name> Board`. */
  title: string;
  /** Who an ask waits on: `board.owner`, else `git config user.name`, else `Owner`. */
  owner: string;
  /** An SVG as a `data:` URL, from `board.logo`; none by default. */
  logo?: string;
  /** What the browser keys its saved choices by: the project name as a slug. */
  key: string;
  /** Agent name to face, from `board.agents`; any other agent has the default face. */
  shapes: Record<string, string>;
  /** The `board.agents` keys with no lane; absent when none is listed, and then every agent shows. */
  roster?: string[];
  /** A helper to the listed name it works under; shown as a label on its own card. */
  lanes?: Record<string, string>;
  /** What `board.agents` says an agent is, by name: `Backend`. */
  roles?: Record<string, string>;
  /** Set by `vulcan board serve`: where the page reads new snapshots from. The static file has none. */
  live?: { stream: string };
  generatedAt: string;
  since: string;
  flows: IFoldedFlow[];
  decisions: Record<string, IFlowDecision>;
  agents: Record<string, IFlowAgent>;
  /** Per agent, the sessions told to look the rules up and the ones that did; absent when the log has no such line. */
  rules?: IRulesShare[];
  /** What each source gave, in words: `event log: 12 lines`, `github: skipped, gh is not installed`. */
  sources: string[];
}
