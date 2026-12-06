import type { TConstValue } from '../../common/index.ts';
import type { IBoardAgent, IBoardDecision, IBoardFlow } from '../../events/fold/types.ts';
import type {
  AutoStartOutcomes,
  BoardRoutes,
  BoardPortStates,
  BoardStates,
  BoardStopReplies,
  ProviderTypes,
} from './constants.ts';

export type TBoardState = TConstValue<typeof BoardStates>;
export type TProviderType = TConstValue<typeof ProviderTypes>;
/** What `tick` did, for a test and for the note the hook prints. */
export type TAutoStart = TConstValue<typeof AutoStartOutcomes>;
export type TBoardStopReply = TConstValue<typeof BoardStopReplies>;
export type TBoardPortState = TConstValue<typeof BoardPortStates>;

/** The code host the board reads, with the host name GitLab is asked at. */
export interface IBoardProvider {
  type: TProviderType;
  host: string;
}
export type TBoardRoute = TConstValue<typeof BoardRoutes>;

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
  flows: IBoardFlow[];
  decisions: Record<string, IBoardDecision>;
  agents: Record<string, IBoardAgent>;
  /** What each source gave, in words: `event log: 12 lines`, `github: skipped, gh is not installed`. */
  sources: string[];
}
