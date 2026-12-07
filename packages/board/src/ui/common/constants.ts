import { FlowFoldConstants } from '@venizia/vulcan/board/shared';

export class BoardLanguages {
  static readonly EN = 'en';
  static readonly VI = 'vi';
}

export class BoardUiConstants {
  /** Names in a flow that are no agent: GitHub's CI and its reviewers. */
  static readonly NOT_AGENTS = new Set<string>([FlowFoldConstants.CI_ACTOR, 'reviewer']);
  /** A line whose `source` says its time was estimated. */
  static readonly APPROXIMATE_SOURCE = /ước lượng/;
  /** How many days a finished flow stays in the done tab. */
  static readonly DONE_DAYS = 7;
  /** A flow with a step still open and no line for this long is stale. */
  static readonly STALE_HOURS = 2;
  /** The state text of an idle agent already says it. */
  static readonly IDLE_TEXT = /^rảnh/;
}

/** The words of the tables the page draws; each word is a key of the dictionary. */
export class BoardTables {
  static readonly STATE_TEXT: Record<string, string> = {
    ask: 'st.ask',
    doing: 'st.doing',
    waiting: 'st.waiting',
    todo: 'st.todo',
    done: 'st.done',
    dropped: 'st.dropped',
  };

  static readonly KIND_TEXT: Record<string, string> = {
    request: 'đề xuất',
    decision: 'quyết định',
    assign: 'giao việc',
    note: 'ghi chú',
    design: 'thiết kế',
    commit: 'code',
    pr: 'PR',
    ci: 'CI',
    review: 'review',
    fix: 'sửa',
    merge: 'merge',
    release: 'phát hành',
    handoff: 'bàn giao',
    msg: 'tin nhắn',
    flow: 'k.flow',
    agent: 'k.agent',
  };
}

/** How an agent's state is said as a word in a sentence. */
export class BoardStateWords {
  static readonly WORD: Record<string, string> = {
    working: 'đang làm',
    you: 'chờ anh',
    idle: 'rảnh',
    blocked: 'bị chặn',
  };
}

/** The state of the stream of `vulcan board serve`. */
export class BoardLiveStates {
  static readonly WAIT = 'wait';
  static readonly ON = 'on';
  static readonly OFF = 'off';
  static readonly BIG = 'big';
}

/** What an agent is shown as. */
export class BoardAgentStatuses {
  static readonly BLOCKED = 'blocked';
  static readonly YOU = 'you';
  static readonly WORKING = 'working';
  static readonly IDLE = 'idle';
}
