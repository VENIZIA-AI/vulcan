import { ConstClass } from '../../common/types.ts';

/**
 * The states a flow is in, in the order the board lists them: the ones `vulcan flow set` states (`FlowStates`, spelt
 * out because the page bundle must not take the events constants; a test holds the two equal).
 */
export class BoardStates {
  static readonly ASK = 'ask';
  static readonly DOING = 'doing';
  static readonly WAITING = 'waiting';
  static readonly TODO = 'todo';
  static readonly DONE = 'done';
  static readonly DROPPED = 'dropped';

  static readonly ORDER = [this.ASK, this.DOING, this.WAITING, this.TODO, this.DONE, this.DROPPED];
}

/** What happened, in the words of the board page. The event log's own kinds are mapped to these. */
export class BoardKinds {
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
export class BoardStatuses {
  static readonly PASS = 'pass';
  static readonly FAIL = 'fail';
  static readonly DONE = 'done';
  static readonly BLOCKED = 'blocked';
  static readonly PARKED = 'parked';
  static readonly DROPPED = 'dropped';
  static readonly CLOSED = 'closed';
  static readonly OPEN = 'open';
}

export class BoardFlags {
  static readonly OUT = '--out';
  static readonly OPEN = '--open';
  static readonly SINCE = '--since';
  static readonly DIR = '--dir';
  static readonly REPO = '--repo';
  /** Leave GitHub out, for a project that is not on it. */
  static readonly NO_GITHUB = '--no-github';
  static readonly PORT = '--port';
}

/** The two routes `vulcan board serve` answers. */
export class BoardRoutes {
  static readonly PAGE = 'page';
  static readonly STREAM = 'stream';
  static readonly STOP = 'stop';
}

/** `vulcan board serve`: where it listens and how much it keeps open. */
export class BoardServe {
  static readonly COMMAND = 'serve';
  static readonly HOST = '127.0.0.1';
  /** The name the address uses: a browser resolves any `.localhost` name to loopback by itself (RFC 6761), so no DNS entry is needed. */
  static readonly DEFAULT_HOSTNAME = 'vulz-board.venizia.ai.localhost';
  /** A `board.hostname` must be one the browser resolves itself: a name that only resolves to loopback through DNS is what a rebinding page uses. */
  static readonly HOSTNAME =
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.localhost$/;

  static readonly DEFAULT_PORT = 4317;
  /**
   * Every refusal of the server carries these headers, so a probe can tell a VULCAN board from another listener, name
   * its version and its project, without a token. The identity value is the running CLI's version, and the root header
   * is the real path of the project root the board serves, through `encodeURI`: a header value holds Latin-1 only.
   */
  static readonly IDENTITY_HEADER = 'x-vulcan-board';
  static readonly ROOT_HEADER = 'x-vulcan-board-root';
  /** The first release whose board sends `ROOT_HEADER` and answers a stop. */
  static readonly STOP_SINCE = '0.5.0-18';
  /** The header a stop request must carry; a browser page cannot set it cross-origin, and the board answers no CORS. */
  static readonly STOP_HEADER = 'x-vulcan-board-stop';
  static readonly STOP_PATH = '/__vulcan/stop';
  /** How long replacing a board of another version waits for the port to free after a stop. */
  static readonly STOP_MS = 2000;
  /** How long the session start waits for something to answer on the port before it starts the board. */
  static readonly PROBE_MS = 300;
  /** The file, under the project's temp folder, that takes the output of a board started by the session. */
  static readonly AUTO_LOG = 'board-serve.log';
  static readonly TOKEN_BYTES = 16;
  static readonly TOKEN_PARAM = 't';
  static readonly PAGE_PATH = '/';
  static readonly STREAM_PATH = '/stream';
  /** `--open` writes its page into a new folder whose name starts with this. */
  static readonly OPEN_DIRECTORY_PREFIX = 'board-open-';
  static readonly OPEN_FILE_NAME = 'index.html';
  /** A folder of that kind this old was left by a run that did not stop, and is removed by the next. */
  static readonly OPEN_STALE_MS = 60_000;
  /** The longest the page stays when nothing reads the board. */
  static readonly OPEN_FILE_TTL_MS = 15_000;
  static readonly MAX_STREAMS = 8;
  static readonly MAX_SNAPSHOT_BYTES = 20_000_000;
  static readonly HEARTBEAT_MS = 15_000;
  static readonly DEBOUNCE_MS = 250;
  static readonly POLL_MS = 2000;
  /** The page gets a fresh snapshot this often even when the log is quiet; GitHub is read at most this often. */
  static readonly REFRESH_MS = 60_000;
}

/** The faces the page can draw for an agent. `bun` is the default; the others are chosen by name in `board.agents`. */
export class BoardShapes extends ConstClass {
  static readonly BUN = 'bun';
  static readonly FLAME = 'flame';
  static readonly EMBER = 'ember';
  static readonly ROCK = 'rock';
  static readonly BANANA = 'banana';
}

export class BoardSources {
  static readonly GITHUB = 'github';
  static readonly GITLAB = 'gitlab';
  /** The sources that are a code host: their lines carry people and bots that are no agent of the project. */
  static readonly HOSTS = new Set<string>([this.GITHUB, this.GITLAB]);
}

/** The code host the board reads pull requests and checks from (`provider.type`). */
export class ProviderTypes {
  static readonly GITHUB = 'github';
  static readonly GITLAB = 'gitlab';
}

export class BoardConstants {
  /** The longest role a `board.agents` value may give an agent. */
  static readonly ROLE_MAX = 60;
  /** What the Claude Code hook is called on a card. */
  static readonly HARNESS_CLAUDE = 'Claude Code';
  /** Who an ask waits on when neither `board.owner` nor `git config user.name` says. */
  static readonly DEFAULT_OWNER = 'Owner';
  static readonly LOGO_MAX_BYTES = 100 * 1024;
  static readonly MANIFEST_FILE = '.agents/local/vulcan.manifest.json';
  static readonly CI_ACTOR = 'CI';
  /** A quiet spell this long ends a stretch of work: the next line starts a new one. */
  static readonly ACTIVE_GAP_MS = 30 * 60 * 1000;
  static readonly UNSORTED = 'Unsorted';
  static readonly DEFAULT_OUT = '.agents/local/reports/board.html';
  static readonly DEFAULT_DAYS = 7;
  static readonly HOUR_MS = 60 * 60 * 1000;
  static readonly DAY_MS = 24 * BoardConstants.HOUR_MS;
  static readonly TEMPLATE = 'templates/board.html';
  static readonly DATA_MARKER = '<!--BOARD_DATA-->';
  /** Where the page takes the design tokens of the project (a `style` with the custom properties). */
  static readonly TOKENS_MARKER = '<!--BOARD_TOKENS-->';
  static readonly GH_TIMEOUT_MS = 15_000;
  static readonly GH_LIMIT = 30;
  /** `owner/name` on GitHub, `group/sub/name` of any depth on GitLab. */
  static readonly PROJECT_PATH = /^[\w.-]+(?:\/[\w.-]+)+$/;
  static readonly GITLAB_DEFAULT_HOST = 'gitlab.com';
  /** A bare host name with an optional port: no scheme, path or credentials, so it can never carry a token elsewhere. */
  static readonly GITLAB_HOST =
    /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::\d{1,5})?$/;

  /** How many pipelines have their jobs read. */
  static readonly GITLAB_JOB_PIPELINES = 10;
  /** A `needs-owner` line whose whole summary is one of these is the harness waiting, not a person asking. */
  static readonly HARNESS_ASKS = new Set<string>([
    'idle_prompt',
    'permission_prompt',
    'elicitation_dialog',
  ]);

  /** Kinds that mean someone did work on the flow, for the holder. */
  static readonly WORK_KINDS = [
    BoardKinds.ASSIGN,
    BoardKinds.DESIGN,
    BoardKinds.COMMIT,
    BoardKinds.PR,
    BoardKinds.FIX,
    BoardKinds.NOTE,
  ];

  /** A later line of one of these kinds answers an ask when no decision does. */
  static readonly PROGRESS_KINDS = [
    BoardKinds.COMMIT,
    BoardKinds.PR,
    BoardKinds.FIX,
    BoardKinds.MERGE,
    BoardKinds.RELEASE,
    BoardKinds.HANDOFF,
  ];
}

/** What the automatic start of the board did. */
export class AutoStartOutcomes {
  static readonly OFF = 'off';
  static readonly RUNNING = 'running';
  static readonly STARTED = 'started';
  static readonly FOREIGN = 'foreign';
  static readonly STALE = 'stale';
  static readonly OCCUPIED = 'occupied';
  static readonly FAILED = 'failed';
}

/**
 * What answers on the board's port: `BOARD`, a VULCAN board of this project at the running version; `STALE`, one of this
 * project at another version, or one too old to name its project; `OCCUPIED`, a VULCAN board of another project; `OTHER`,
 * anything else, or no answer in time; `FREE`, nothing listens.
 */
export class BoardPortStates {
  static readonly BOARD = 'board';
  static readonly STALE = 'stale';
  static readonly OCCUPIED = 'occupied';
  static readonly OTHER = 'other';
  static readonly FREE = 'free';
}

/** How a board answered a stop request: `STOPPED` on 200, `REFUSED` on any other answer or a failed connection. */
export class BoardStopReplies {
  static readonly STOPPED = 'stopped';
  static readonly REFUSED = 'refused';
}

/** The owner's answer to a flow, as the page says it. */
export class BoardDecisionChoices {
  static readonly APPROVE = 'approve';
  static readonly LATER = 'later';
  static readonly REJECT = 'reject';
}

/** Whether an agent is at work. */
export class BoardAgentStates {
  static readonly WORKING = 'working';
  static readonly IDLE = 'idle';
}
