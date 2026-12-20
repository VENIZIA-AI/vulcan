import type { TConstValue } from '@venizia/vulcan-okf';
import type { IFlowEvent, IFoldedFlow } from '@venizia/vulcan/board/shared';
import type { BoardAgentStatuses, BoardLanguages, BoardLiveStates } from './constants.ts';

export type TBoardLanguage = TConstValue<typeof BoardLanguages>;

export type TLiveState = TConstValue<typeof BoardLiveStates>;

export type TAgentStatus = TConstValue<typeof BoardAgentStatuses>;

export type TTranslate = (key: string) => string;

/** What the list, the detail and the graph draw of one flow. */
export interface IFlowView {
  flow: IFoldedFlow;
  holder: string;
  evs: IFlowEvent[];
  last: IFlowEvent;
  lastAsk?: IFlowEvent;
  /** Only `flow` lines and plumbing: no work logged yet. */
  noWork: boolean;
}

/** One agent of the dock and the graph. */
export interface IAgentRow {
  n: string;
  /** The newest moment the agent was heard from: its record or its last line. */
  lastAt: string | null;
  st: TAgentStatus;
  flow: string | null;
  text: string;
}
