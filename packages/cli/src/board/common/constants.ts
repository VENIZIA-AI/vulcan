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

/** The flags of `vulcan board show` and `vulcan board serve`. */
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

/** The routes `vulcan board serve` answers. */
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

/** The code host the board reads pull requests and checks from (`provider.type`). */
export class ProviderTypes {
  static readonly GITHUB = 'github';
  static readonly GITLAB = 'gitlab';
}

/** The limits and defaults of the board's config and page. */
export class BoardConstants {
  /** The longest role a `board.agents` value may give an agent. */
  static readonly ROLE_MAX = 60;
  /** Who an ask waits on when neither `board.owner` nor `git config user.name` says. */
  static readonly DEFAULT_OWNER = 'Owner';
  static readonly LOGO_MAX_BYTES = 100 * 1024;
  static readonly MANIFEST_FILE = '.agents/local/vulcan.manifest.json';
  static readonly DEFAULT_OUT = '.agents/local/reports/board.html';
  /** The page of `@venizia/vulcan-board`, in its `base/` folder. */
  static readonly TEMPLATE = 'board.html';
  static readonly DATA_MARKER = '<!--BOARD_DATA-->';
  /** Where the page takes the design tokens of the project (a `style` with the custom properties). */
  static readonly TOKENS_MARKER = '<!--BOARD_TOKENS-->';
  static readonly GH_TIMEOUT_MS = 15_000;
  static readonly GH_LIMIT = 30;
  /** A whole flow id, `EventConstants.FLOW_EXACT` spelt out because the page bundle must not take the events constants; a test holds the two equal. */
  static readonly FLOW_ID = /^(?:VULZ-[A-Z0-9]{2,8}-(?:\d+|T[A-Z2-7]{8})|F-\d+)$/;
  /** `owner/name` on GitHub. */
  static readonly GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/;
  /** `owner/name` on GitHub, `group/sub/name` of any depth on GitLab. */
  static readonly PROJECT_PATH = /^[\w.-]+(?:\/[\w.-]+)+$/;
  static readonly GITLAB_DEFAULT_HOST = 'gitlab.com';
  /** A bare host name with an optional port: no scheme, path or credentials, so it can never carry a token elsewhere. */
  static readonly GITLAB_HOST =
    /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*(?::\d{1,5})?$/;

  /** How many pipelines have their jobs read. */
  static readonly GITLAB_JOB_PIPELINES = 10;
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
