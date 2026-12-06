import { BoardFoldConstants } from '../../../events/fold/constants.ts';

export class BoardLanguages {
  static readonly EN = 'en';
  static readonly VI = 'vi';
}

export class BoardUiConstants {
  /** Names in a flow that are no agent: GitHub's CI and its reviewers. */
  static readonly NOT_AGENTS = new Set<string>([BoardFoldConstants.CI_ACTOR, 'reviewer']);
  /** A line whose `source` says its time was estimated. */
  static readonly APPROXIMATE_SOURCE = /ước lượng/;
  /** An agent not heard from for this long is listed under Earlier, not as a card of its own. */
  static readonly EARLIER_HOURS = 24;
  /** How many days a finished flow stays in the Done group. */
  static readonly DONE_DAYS = 7;
  /** A flow with a step still open and no line for this long is stale. */
  static readonly STALE_HOURS = 2;
  /** The state text of an idle agent already says it. */
  static readonly IDLE_TEXT = /^rảnh/;
}

/** The words and the order of the tables the page draws; each word is a key of the dictionary. */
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

  /** The groups of the list, in order, with the swatch colour and whether they start open. */
  static readonly GROUPS = [
    { key: 'ask', label: 'st.ask', swatch: 'var(--ink)', open: true },
    { key: 'doing', label: 'st.doing', swatch: 'var(--accent)', open: true },
    { key: 'waiting', label: 'st.waiting', swatch: 'var(--line-2)', open: true },
    { key: 'todo', label: 'st.todo', swatch: 'var(--line-2)', open: true },
    { key: 'done', label: 'g.done', swatch: 'var(--ok)', open: false },
    { key: 'dropped', label: 'st.dropped', swatch: 'var(--line-2)', open: false },
  ];
}

/** How an agent's state is said: as a pill and as a word in a sentence. */
export class BoardStateWords {
  static readonly PILL: Record<string, string> = {
    working: 'Đang làm',
    you: 'Chờ anh',
    idle: 'Rảnh',
    blocked: 'Bị chặn',
  };

  static readonly WORD: Record<string, string> = {
    working: 'đang làm',
    you: 'chờ anh',
    idle: 'rảnh',
    blocked: 'bị chặn',
  };
}

/** A kept on or off choice, as the browser stores it. */
export class BoardSwitches {
  static readonly OFF = '0';
  static readonly ON = '1';
}

/** The themes the header switches between. */
export class BoardThemes {
  static readonly LIGHT = 'light';
  static readonly DARK = 'dark';
  static readonly SYSTEM = 'system';
}

/** The state of the stream of `vulcan board serve`. */
export class BoardLiveStates {
  static readonly WAIT = 'wait';
  static readonly ON = 'on';
  static readonly OFF = 'off';
  static readonly BIG = 'big';
}

/** How the work is drawn. */
export class BoardWorkViews {
  static readonly CARDS = 'cards';
  static readonly COMPACT = 'compact';
  static readonly TABLE = 'table';
}

/** The columns of the work table. */
export class BoardWorkColumns {
  static readonly ORDER = 'order';
  static readonly CODE = 'code';
  static readonly TITLE = 'title';
  static readonly STEP = 'step';
  static readonly STATE = 'state';
  static readonly STEPS = 'steps';
  static readonly PR = 'pr';
}

/** What a new line of the log is, for the count in the header; `OTHER` keeps the parts adding up to the total. */
export class BoardEntryTypes {
  static readonly FLOWS = 'flows';
  static readonly NOTES = 'notes';
  static readonly DECISIONS = 'decisions';
  static readonly COMMENTS = 'comments';
  static readonly OTHER = 'other';
}

/** The direction of a sorted column. */
export class BoardSortOrders {
  static readonly ASCENDING = 'ascending';
  static readonly DESCENDING = 'descending';
}

/** What an agent is shown as. */
export class BoardAgentStatuses {
  static readonly BLOCKED = 'blocked';
  static readonly YOU = 'you';
  static readonly WORKING = 'working';
  static readonly IDLE = 'idle';
}
