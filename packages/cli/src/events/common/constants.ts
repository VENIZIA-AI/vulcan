import { EventActorNames } from './actor-names.ts';
import { ConstClass } from '../../common/types.ts';
import type { IFlowStateRule, IFlowText, TFlowState } from './types.ts';

/** What giving a flow a numbered id came to. */
export class AliasOutcomes extends ConstClass {
  static readonly DONE = 'done';
  /** Done before: nothing changed. */
  static readonly KNOWN = 'known';
  /** The number is already another flow here: nothing changed. */
  static readonly TAKEN = 'taken';
}

/** What happened. A board reads these; add one only when a reader needs to tell it apart. */
export class EventTypes extends ConstClass {
  static readonly SESSION_START = 'session-start';
  /** No longer written (a turn that ends is not an event); read so a log written before still folds until its retention removes it. */
  static readonly SESSION_STOP = 'session-stop';
  static readonly MSG_SENT = 'msg-sent';
  static readonly MSG_RECEIVED = 'msg-received';
  static readonly NEEDS_OWNER = 'needs-owner';
  /** A subagent started: its session is busy until it stops. */
  static readonly SUBAGENT_START = 'subagent-start';
  static readonly SUBAGENT_STOP = 'subagent-stop';
  static readonly COMMIT = 'commit';
  static readonly PR = 'pr';
  /** The owner's answer to a flow, written by whoever relays it; its `status` says which. */
  static readonly DECISION = 'decision';
  /** A flow's title and the one-line reason for it, in the owner's language; the newest per flow wins. */
  static readonly FLOW = 'flow';
  /** Something was put live; a milestone of its flow, like a merge. Its summary says what. */
  static readonly DEPLOY = 'deploy';
  /** No longer written (a tool that is used is not an event); read so a log written before still folds until its retention removes it. */
  static readonly TOOL_TICK = 'tool-tick';
  /** The tokens a Claude Code session or subagent used since the last such line, as numbers and a model: never a price. */
  static readonly USAGE = 'usage';
  /** The work order: the ids of the flows in their order, whole on every line; the newest wins. Only `flow set` writes it. */
  static readonly QUEUE = 'queue';
  /** A flow was given another id (`flowId` the old one, `ref` the new one). Only the store writes it. */
  static readonly ALIAS = 'flow-alias';
  /** The rules-before-edit hook told a session to look the rules up, at its first edit of a kind of file: its summary is the kind. */
  static readonly RULES_SHOWN = 'rules-shown';
  /** A session read the rules: its summary is how, `get` or `search-get`. Read from the shell call; a read through the atlas server has no session and is not counted. */
  static readonly RULES_READ = 'rules-read';
  /** Lines only vulcan itself writes: `event add` refuses them and the help does not list them. */
  static readonly RESERVED: readonly string[] = [
    EventTypes.QUEUE,
    EventTypes.ALIAS,
    EventTypes.RULES_SHOWN,
    EventTypes.RULES_READ,
  ];

  /** The types `event add` takes. */
  static addable(): string[] {
    return EventTypes.values().filter((value) => {
      return !EventTypes.RESERVED.includes(value);
    });
  }
}

/** What a `decision` line says: the owner approved, parked or rejected the flow. */
export class EventStatuses extends ConstClass {
  static readonly APPROVE = 'approve';
  static readonly PARK = 'park';
  static readonly REJECT = 'reject';
}

/** Who wrote the line: the hook installed for Claude Code, or `vulcan event add`. */
export class EventSources extends ConstClass {
  static readonly CLAUDE_HOOK = 'claude-hook';
  static readonly ANTIGRAVITY_HOOK = 'antigravity-hook';
  static readonly OMP_HOOK = 'omp-hook';
  static readonly CLI = 'cli';
  /** The git `post-commit` hook of a developer's own shell. */
  static readonly GIT_HOOK = 'git-hook';
  /** The process that ships events to a parent or a server. */
  static readonly SHIPPER = 'shipper';
}

/** What a shell call did that the board should know; the Bash hook writes a fixed line for each. */
export class GitActivities extends ConstClass {
  static readonly COMMIT = 'commit';
  static readonly PR_OPEN = 'pr-open';
  static readonly PR_MERGE = 'pr-merge';
}

/** The database of the event log, shared with the shipping tables: `.agents/local/vulz.db`. */
export class EventStoreConstants {
  static readonly FILE = 'vulz.db';
  /**
   * The schema version in `PRAGMA user_version` is `MAJOR * MAJOR_STEP` plus the number of migrations applied. A migration
   * that an older writer cannot work with raises `MAJOR`; one that only adds leaves it.
   */
  static readonly MAJOR_STEP = 1000;
  static readonly MAJOR = 0;
  /** The wait for a lock held by another process; a hook overrides it with `HOOK_BUSY_TIMEOUT_MS`. */
  static readonly BUSY_TIMEOUT_MS = 5000;
  static readonly HOOK_BUSY_TIMEOUT_MS = 3000;
  /** How long to wait before asking again for the journal mode, which SQLite refuses at once while another process sets it. */
  static readonly RETRY_MS = 20;
  /** The most bytes of one event line, counted in bytes: `length(line)` would count characters. */
  static readonly MAX_LINE_BYTES = 65_536;
  /** A retention transaction holds the write lock for a few milliseconds: at most this many rows, and about this many bytes. */
  static readonly RETENTION_CHUNK_ROWS = 500;
  static readonly RETENTION_CHUNK_BYTES = 2_000_000;
  /** A log file (the `-wal` side file) past this size is a warning: a process holds the database open and nothing can fold it in. */
  static readonly WAL_WARN_BYTES = 128 * 1024 * 1024;
  /** The `meta` key that holds the moment the live size crossed twice the limit. */
  static readonly RETENTION_CAP_KEY = 'retention_cap_active';
  /** What a database with its schema and no row holds: a `maxSize` under it cannot be reached. */
  static readonly EMPTY_BYTES = 184_320;
  /** The highest `seq` retention ever deleted: a cursor behind it lost rows while its name was not running. */
  static readonly RETENTION_DELETED_KEY = 'retention_deleted_to';
  /** A shipper lock whose last beat is older than this is stale. */
  static readonly LOCK_STALE_MS = 15_000;
  /** The actor of a line the store writes about a transport (a cursor that was created or rebound). */
  static readonly TRANSPORT_ACTOR = 'vulcan';
  /** A new counter starts after the seed (`?2 - 1`) and after every number a flow row of the project already has. */
  static readonly COUNTER_SEED =
    'INSERT INTO flow_counter (project, next) VALUES (?1, max(?2, (SELECT coalesce(max(num), 0) + 1 FROM flow WHERE project = ?1))) ON CONFLICT (project)';

  /** `meta` key of `<url> <project key>`: the allocating server that holds the numbers given out here. */
  static readonly REGISTERED_KEY = 'flows_registered_for';
  /** The file beside the database that holds its origin. */
  static readonly ORIGIN_FILE = 'origin';
  static readonly ORIGIN = /^[0-9a-f]{16}$/;
  /** A name the origin file is written under before it is renamed into place. */
  static readonly ORIGIN_DRAFT = /^origin\.\d+$/;
  /** `meta` key of the lease of a register call, `<pid>.<token> <expiry in ms>`: one runs at a time. */
  static readonly REGISTERING_KEY = 'flows_registering';
  /** `meta` key of the numbers a register call under way sends: a number given out locally meanwhile removes it. */
  static readonly REGISTER_MARK_KEY = 'flows_register_mark';
  /** Run with every number given out here: a server that allocates does not know it, so it is registered again. */
  static readonly FORGET_REGISTRATION =
    "DELETE FROM meta WHERE key IN ('flows_registered_for', 'flows_register_mark')";

  /** `meta` key of the last refusal of the allocating server that was noted, so it is noted once. */
  static readonly ALLOCATE_NOTED_KEY = 'allocate_noted';
  /** `meta` key prefix, followed by a temporary id that stays one. */
  static readonly STUCK_KEY = 'allocate_stuck:';
  /**
   * One entry per schema version, applied in order. An entry, once released, is never changed; the one exception is the
   * first four, which replace the single entry an earlier prerelease carried: no released version had a caller of it, so no
   * user's file holds that table. The event is stored whole as one JSON line, its time in one written form, and every
   * column is read from the line, so the two cannot differ. `seq` never gives a number again, also after rows are
   * deleted: a reader keeps the last one it has seen.
   */
  static readonly MIGRATIONS: readonly string[] = [
    // M1: identity
    `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
     INSERT INTO meta (key, value) VALUES ('origin', lower(hex(randomblob(8)))), ('fingerprint_key', lower(hex(randomblob(32))));
     CREATE TABLE project (key TEXT PRIMARY KEY CHECK (length(key) BETWEEN 2 AND 8 AND key NOT GLOB '*[^A-Z0-9]*'),
       name TEXT NOT NULL, created TEXT NOT NULL) STRICT;
     CREATE TABLE flow_counter (project TEXT PRIMARY KEY REFERENCES project (key), next INTEGER NOT NULL CHECK (next >= 1)) STRICT;
     CREATE TABLE flow (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES project (key), num INTEGER,
       is_temp INTEGER NOT NULL CHECK (is_temp IN (0, 1)), created TEXT NOT NULL,
       CHECK ((is_temp = 1 AND num IS NULL) OR (is_temp = 0 AND num >= 1))) STRICT;
     CREATE UNIQUE INDEX flow_project_num ON flow (project, num) WHERE num IS NOT NULL;
     CREATE TABLE flow_alias (alias TEXT PRIMARY KEY, flow_id TEXT NOT NULL REFERENCES flow (id), created TEXT NOT NULL) STRICT;`,
    // M2: events
    `CREATE TABLE event (
       seq INTEGER PRIMARY KEY AUTOINCREMENT,
       line TEXT NOT NULL CHECK (json_type(line) = 'object' AND json_type(line, '$.id') = 'text'
         AND length(json_extract(line, '$.id')) BETWEEN 8 AND 64
         AND length(CAST(line AS BLOB)) <= ${EventStoreConstants.MAX_LINE_BYTES}
         AND json_extract(line, '$.id') NOT GLOB '*[^A-Za-z0-9-]*'),
       id TEXT NOT NULL GENERATED ALWAYS AS (json_extract(line, '$.id')) VIRTUAL,
       ts TEXT NOT NULL GENERATED ALWAYS AS (json_extract(line, '$.ts')) VIRTUAL,
       type TEXT NOT NULL GENERATED ALWAYS AS (json_extract(line, '$.type')) VIRTUAL,
       actor TEXT NOT NULL GENERATED ALWAYS AS (json_extract(line, '$.actor')) VIRTUAL,
       project TEXT NOT NULL GENERATED ALWAYS AS (json_extract(line, '$.project')) VIRTUAL,
       flow_id TEXT GENERATED ALWAYS AS (json_extract(line, '$.flowId')) VIRTUAL
     ) STRICT;
     CREATE UNIQUE INDEX event_project_id ON event (project, id);
     CREATE INDEX event_ts ON event (ts);
     CREATE INDEX event_project_ts ON event (project, ts);
     CREATE INDEX event_flow ON event (flow_id, ts);`,
    // M3: shipping (the outbox is the event table plus one cursor per transport)
    `CREATE TABLE ship_cursor (transport TEXT PRIMARY KEY CHECK (transport IN ('parent', 'http', 'tcp', 'udp')),
       destination TEXT NOT NULL, acked_seq INTEGER NOT NULL DEFAULT 0 CHECK (acked_seq >= 0),
       tries INTEGER NOT NULL DEFAULT 0, next_try_ms INTEGER, last_error TEXT, halted_fingerprint TEXT,
       bound_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL) STRICT;
     CREATE TABLE ship_dead (transport TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, line TEXT NOT NULL,
       reason TEXT NOT NULL CHECK (reason IN ('bad_event', 'scope', 'too_big')), ts TEXT NOT NULL,
       PRIMARY KEY (transport, seq)) STRICT;
     CREATE TABLE ship_loss (crossed_ms INTEGER NOT NULL, transport TEXT NOT NULL, from_seq INTEGER NOT NULL,
       to_seq INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (crossed_ms, transport)) STRICT;
     CREATE TABLE shipper_lock (transport TEXT PRIMARY KEY, owner TEXT NOT NULL, pid INTEGER NOT NULL,
       beat_ms INTEGER NOT NULL) STRICT;`,
    // M4: the token meter and the session marks
    `CREATE TABLE usage_cursor (ref TEXT PRIMARY KEY, offset INTEGER NOT NULL CHECK (offset >= 0), message TEXT,
       ts TEXT NOT NULL) STRICT;
     CREATE TABLE session_mark (folder TEXT NOT NULL, actor TEXT NOT NULL, at_ms INTEGER NOT NULL,
       PRIMARY KEY (folder, actor)) STRICT;`,
    // M5: named transports. A transport is a name; the rule for a name lives in the config schema, so the cursor drops its CHECK on the four old words.
    // The rows stay as they are. When M5 was added no release carried a vulz.db, so only development databases held rows.
    `CREATE TABLE ship_cursor_new (transport TEXT PRIMARY KEY, destination TEXT NOT NULL,
       acked_seq INTEGER NOT NULL DEFAULT 0 CHECK (acked_seq >= 0), tries INTEGER NOT NULL DEFAULT 0, next_try_ms INTEGER,
       last_error TEXT, halted_fingerprint TEXT, bound_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL) STRICT;
     INSERT INTO ship_cursor_new (transport, destination, acked_seq, tries, next_try_ms, last_error, halted_fingerprint, bound_ms, updated_ms)
       SELECT transport, destination, acked_seq, tries, next_try_ms, last_error, halted_fingerprint, bound_ms, updated_ms FROM ship_cursor;
     DROP TABLE ship_cursor;
     ALTER TABLE ship_cursor_new RENAME TO ship_cursor;`,
    // M6: the alias lines are few among the events, and every read needs them all.
    `CREATE INDEX event_alias ON event (ts, id) WHERE type = 'flow-alias';`,
    // M7: who gave a flow its number, and in `registered_to` the JSON list of the server urls that gave or took it.
    `ALTER TABLE flow ADD COLUMN origin TEXT NOT NULL DEFAULT 'local' CHECK (origin IN ('local', 'server'));
     ALTER TABLE flow ADD COLUMN registered_to TEXT;`,
    // M8: a dead letter may be 'fragment_lost'. SQLite cannot change a CHECK, so the table is made again; an older writer's three reasons still fit.
    `DROP TABLE IF EXISTS ship_dead_new;
     CREATE TABLE ship_dead_new (transport TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, line TEXT NOT NULL,
       reason TEXT NOT NULL CHECK (reason IN ('bad_event', 'scope', 'too_big', 'fragment_lost')), ts TEXT NOT NULL,
       PRIMARY KEY (transport, seq)) STRICT;
     INSERT INTO ship_dead_new (transport, seq, id, line, reason, ts)
       SELECT transport, seq, id, line, reason, ts FROM ship_dead;
     DROP TABLE ship_dead;
     ALTER TABLE ship_dead_new RENAME TO ship_dead;`,
    // M9: what an ingest server keeps. Every database gets it: on a client the column stays null and the tables stay empty.
    // A number belongs to the `origin` of one database copy; `ingest_moved` is the new number a copy got for one another owned.
    `ALTER TABLE event ADD COLUMN received_ms INTEGER;
     CREATE INDEX event_received ON event (received_ms) WHERE received_ms IS NOT NULL;
     CREATE TABLE ingest_token (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, projects TEXT NOT NULL, origin TEXT,
       created TEXT NOT NULL, revoked TEXT) STRICT;
     CREATE TABLE ingest_number (project TEXT NOT NULL, num INTEGER NOT NULL CHECK (num >= 1), origin TEXT NOT NULL,
       PRIMARY KEY (project, num)) STRICT;
     CREATE TABLE ingest_moved (project TEXT NOT NULL, origin TEXT NOT NULL, from_num INTEGER NOT NULL,
       to_num INTEGER NOT NULL, PRIMARY KEY (project, origin, from_num),
       FOREIGN KEY (project, to_num) REFERENCES ingest_number (project, num)) STRICT;
     CREATE INDEX ingest_moved_pair ON ingest_moved (project, from_num, to_num);
     CREATE TABLE ingest_copy (project TEXT NOT NULL, origin TEXT NOT NULL, PRIMARY KEY (project, origin)) STRICT;`,
  ];

  static readonly VERSION =
    EventStoreConstants.MAJOR * EventStoreConstants.MAJOR_STEP +
    EventStoreConstants.MIGRATIONS.length;
}

/** The state of a flow, as `vulcan flow set` states it. */
export class FlowStates extends ConstClass {
  static readonly TODO = 'todo';
  static readonly DOING = 'doing';
  static readonly WAITING = 'waiting';
  static readonly ASK = 'ask';
  static readonly DONE = 'done';
  static readonly DROPPED = 'dropped';
}

/** What a state means and does. The command's help and errors, the guard, the board and the docs go by this list. */
export class FlowStateRules {
  static readonly OF: Record<TFlowState, IFlowStateRule> = {
    todo: { meaning: 'planned, not started', passesCommit: false, isClosed: false },
    doing: { meaning: 'being worked on now', passesCommit: true, isClosed: false },
    waiting: {
      meaning: 'paused, or waiting for something else',
      passesCommit: false,
      isClosed: false,
    },
    ask: { meaning: 'waiting for the owner to answer', passesCommit: true, isClosed: false },
    done: { meaning: 'all of it is live', passesCommit: false, isClosed: true },
    dropped: { meaning: 'will not be done', passesCommit: false, isClosed: true },
  };
}

export class EventSubcommands {
  static readonly SET = 'set';
  /** `flow show`: reads one flow; `command.ts` hands it on whole. */
  static readonly SHOW = 'show';
  static readonly ADD = 'add';
  static readonly TAIL = 'tail';
  /** What the git `post-commit` hook runs: logs the commit just made, and never fails. */
  static readonly COMMIT_HOOK = 'commit-hook';
  /** `event ship`: runs the shipper of a transport; `transports/ship-command.ts` takes it whole. */
  static readonly SHIP = 'ship';
  /** Removed: kept to answer with what replaces it. */
  static readonly STEP = 'step';
}

export class EventFlags {
  /** `commit-hook` only: the top level of the repository that committed. */
  static readonly REPO = '--repo';
  /** `commit-hook` only: the commit the hook ran for, as it read `HEAD` before it started the command. */
  static readonly SHA = '--sha';
  /** `commit-hook` only: the branch the commit was made on, as the hook read it; empty on a detached `HEAD`. */
  static readonly BRANCH = '--branch';
  /** `event ship`: look at every active transport of this project and start the shippers that have rows to send. */
  static readonly WAKE = '--wake';
  /** `event ship <name>`: clear a halt and the wait, then start the shipper. */
  static readonly RESUME = '--resume';
  /** `event ship <name>`: delete the cursor, lock and dead letters of a name that is not active. */
  static readonly FORGET = '--forget';
  /** `event ship <name>`: send the events from this time again. */
  static readonly BACKFILL = '--backfill';
  /** The lists of a flow line, each given again in full on every line: the last line wins as a whole. */
  static readonly STEP = '--step';
  static readonly CHECK = '--check';
  static readonly APP = '--app';
  static readonly DUE = '--due';
  static readonly TYPE = '--type';
  static readonly SUMMARY = '--summary';
  static readonly FLOW = '--flow';
  static readonly REF = '--ref';
  static readonly STATUS = '--status';
  static readonly TITLE = '--title';
  static readonly WHY = '--why';
  static readonly CONTEXT = '--context';
  static readonly NEXT = '--next';
  static readonly ACTOR = '--actor';
  static readonly DIR = '--dir';
  static readonly SINCE = '--since';
  static readonly JSON = '--json';
  /** `vulcan flow show`: how many of the flow's last events to print. */
  static readonly EVENTS = '--events';
  /** `vulcan flow set`: moves the flow to the front, behind another one, or to the end of the work order. */
  static readonly TOP = '--top';
  static readonly AFTER = '--after';
  static readonly END = '--end';
  /** `vulcan flow set`: the number of a step or check to remove; may be given several times. */
  static readonly DROP = '--drop';
  /** `vulcan flow set`: the number of a step or check to set done; may be given several times. */
  static readonly DONE = '--done';
  /** `vulcan flow set`: the number of a done step or check to open again; may be given several times. */
  static readonly OPEN = '--open';

  /** Every flag the command knows: a list value that is one of them is a flag with its value missing. */
  static readonly KNOWN = new Set<string>([
    this.STEP,
    this.CHECK,
    this.APP,
    this.DUE,
    this.TYPE,
    this.SUMMARY,
    this.FLOW,
    this.REF,
    this.STATUS,
    this.TITLE,
    this.WHY,
    this.CONTEXT,
    this.NEXT,
    this.ACTOR,
    this.DIR,
    this.SINCE,
    this.JSON,
    this.EVENTS,
    this.DONE,
    this.DROP,
    this.OPEN,
    this.TOP,
    this.AFTER,
    this.END,
  ]);
}

/** The names a Claude Code hook payload carries, as Claude Code 2.1.317 sends them. */
export class ClaudeHookEvents {
  static readonly SESSION_START = 'SessionStart';
  static readonly SUBAGENT_START = 'SubagentStart';
  static readonly SUBAGENT_STOP = 'SubagentStop';
  static readonly PRE_TOOL_USE = 'PreToolUse';
  static readonly POST_TOOL_USE = 'PostToolUse';
  /** The cross-session tool whose calls are logged as `msg-sent`. */
  static readonly SEND_MESSAGE_TOOL = 'SendMessage';
  /** The shell tool: only its class of command (a commit, a pull request opened or merged) is logged, never the command. */
  static readonly BASH_TOOL = 'Bash';
  /** The file-editing tools: a call marks that the session edited, for the Stop hook; the path and the content stay unread. */
  static readonly EDIT_TOOLS = new Set<string>(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
  /** The notification types earlier releases logged as waiting for a person; read so their lines keep their meaning. */
  static readonly OWNER_NOTIFICATIONS = new Set<string>([
    'permission_prompt',
    'idle_prompt',
    'elicitation_dialog',
  ]);
}

/** The size units of `events.maxSize`: a number and one of these, such as `50MB`. */
export class EventSizeUnits {
  static readonly BYTES: Record<string, number> = {
    KB: 1024,
    MB: 1024 * 1024,
    GB: 1024 * 1024 * 1024,
  };

  static readonly PATTERN = /^(\d+(?:\.\d+)?)\s?(KB|MB|GB)$/i;
}

/** The limits, names and patterns of the event log and its flows. */
export class EventConstants {
  /** What the log keeps when `board.events.hooks.use` is on and the project sets no limit. */
  static readonly DEFAULT_MAX_SIZE = '50MB';
  static readonly DEFAULT_MAX_AGE_DAYS = 30;
  /** Relative to the project root; the default place of the log. */
  static readonly DEFAULT_DIRECTORY = '.agents/local/events';
  static readonly MANIFEST_FILE = '.agents/local/vulcan.manifest.json';
  /** A day file of the log: `<local day>.jsonl`; the capture is the day. */
  static readonly DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
  /** What `--dir` and `board.events.dir` say now: the log is one database, not a folder to choose. */
  static readonly DIR_GONE =
    'the events folder is gone: the event log is the database .agents/local/vulz.db of the project';

  /** A full commit id: 40 hex digits, or 64 for SHA-256. */
  static readonly COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
  static readonly SUMMARY_MAX = 200;
  /** Ends a text that was cut at its maximum. */
  static readonly ELLIPSIS = '…';
  /** A flow's context is a few sentences, not a summary line. */
  static readonly CONTEXT_MAX = 600;
  /** What a sent message is called when its sender gave no label: the text of a message is never used. */
  static readonly MESSAGE_SENT_LABEL = 'message sent';
  /** The fixed summaries of the lines the Bash hook writes, and what the Stop hook looks for. */
  static readonly COMMIT_LABEL = 'commit';
  static readonly PR_OPEN_LABEL = 'pull request opened';
  static readonly PR_MERGE_LABEL = 'pull request merge';
  /** The fixed summary of a `usage` line. */
  static readonly USAGE_LABEL = 'tokens';
  /** What the usage meter reads of a transcript it meets for the first time: a longer one is marked at its end and counts nothing. */
  static readonly USAGE_FIRST_READ_MAX = 128 * 1024 * 1024;
  /** The model named on a `usage` line that only moves the mark (a transcript too long to read the first time). */
  static readonly USAGE_NO_MODEL = 'none';
  static readonly REF_MAX = 120;
  /** A flow line's lists: how many items, and how long one is. */
  static readonly ITEM_COUNT_MAX = 30;
  /** The highest number a step or check can have. */
  static readonly ITEM_NUMBER_MAX = 999_999_999;
  /** How far back the hooks look for a session's flow: they read the log on every prompt. */
  static readonly MIRROR_DAYS = 3;
  /** How many of a session's flows are checked for being over before the search gives up. */
  static readonly LAST_OPENED_CHECKS = 5;
  static readonly ITEM_TEXT_MAX = 200;
  static readonly APP_COUNT_MAX = 12;
  static readonly APP_TEXT_MAX = 40;
  /** A due date is a day: `2026-11-08`. */
  static readonly DUE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  static readonly MODEL_MAX = 80;
  static readonly ACTOR_MAX = 80;
  static readonly REDACTED = '[redacted]';
  /** How much of a long text the redaction reads for a result of `max` characters: `max * factor`, at least `min`. */
  static readonly REDACT_SCAN = { factor: 4, min: 1024 };
  /** A flow is named `VULZ-<key>-<number>`; the older `F-<number>` is still read and shows as the new form. */
  static readonly FLOW_PREFIX = 'VULZ';
  /** A source that ends so is a hook: it keeps one connection and waits at most a second for a lock. */
  static readonly HOOK_SOURCE_SUFFIX = '-hook';
  static readonly FLOW_ID = 'VULZ-[A-Z0-9]{2,8}-(?:\\d+|T[A-Z2-7]{8})|F-\\d+';
  /** A flow id with its number: not a temporary one, `VULZ-<key>-T<8 of A-Z2-7>`, which a server has not numbered yet. */
  static readonly FLOW_NUMBERED = /^VULZ-[A-Z0-9]{2,8}-\d+$/;
  /** The end of an id with a number a flow can have: 1 to 999,999,999, without leading zeros. */
  static readonly FLOW_BOUNDED = /-[1-9]\d{0,8}$/;
  static readonly FLOW_PATTERN = new RegExp(`\\b(?:${EventConstants.FLOW_ID})\\b`);
  static readonly FLOW_EXACT = new RegExp(`^(?:${EventConstants.FLOW_ID})$`);
  /** `Flow: <id>` in a message's first line. */
  static readonly FLOW_LINE = new RegExp(`\\bFlow:\\s*(${EventConstants.FLOW_ID})\\b`);
  /** An older flow id, `F-<number>`. */
  static readonly FLOW_LEGACY = /^F-\d+$/;
  /** The folder of claims beside the day files: one file per flow number given, so a number is never given twice. */
  static readonly FLOW_CLAIM_DIR = '.flow-ids';
  /** How many recent flows a refusal lists. */
  static readonly FLOW_RECENT_COUNT = 5;
  static readonly UNKNOWN_ACTOR = EventActorNames.UNKNOWN;
  static readonly UNNAMED_PREFIX = EventActorNames.UNNAMED_PREFIX;
  /** The `nameSource` values of a name Claude Code made up (from the folder, a counter or a clash), not a person's. */
  static readonly MADE_UP_NAME_SOURCES = new Set(['derived', 'auto', 'collision']);
  static readonly ACTOR_ENV = 'VULCAN_ACTOR';
  static readonly SESSION_ENV = 'CLAUDE_CODE_SESSION_ID';
  static readonly CONFIG_DIR_ENV = 'CLAUDE_CONFIG_DIR';
  static readonly DAY_MS = 24 * 60 * 60 * 1000;
  /** The Stop hook holds on an edit of the session only this long after its newest flow line and its last reminder. */
  static readonly EDIT_HOLD_MS = 30 * 60 * 1000;
  /** The folder of the events folder that holds, per session, when the Stop hook last reminded it. */
  static readonly REMINDER_DIR = '.stale-reminders';
  /** A reminder file this old (by its modified time) is removed the next time one is written. */
  static readonly STALE_REMINDER_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  /** The folder of the events folder that holds, per session, when it last edited a file with a tool. */
  static readonly OWN_EDIT_DIR = '.own-edits';
}

/** The commands this release removed, each with what replaces it. */
export class RemovedFlowForms {
  static readonly STEP =
    'vulcan flow set <flow id> --done <number of the step> (also --step, --drop, --open, --next, --context)';

  static readonly OF: Record<string, string> = {
    '--order': 'vulcan flow set <flow id> --top, --after <flow id> or --end',
    '--step-done':
      "vulcan flow add --title '<what this work is>' --step '<text>', then vulcan flow set <flow id> --done <number>",
    '--check-done':
      "vulcan flow add --title '<what this work is>' --check '<text>', then vulcan flow set <flow id> --done <number>",
    '--flow': 'vulcan flow set <flow id> --title, --why, --context, --next, --step',
  };
}

export class FlowFields {
  static readonly TEXTS: readonly IFlowText[] = [
    { flag: EventFlags.TITLE, max: EventConstants.SUMMARY_MAX, clears: false },
    { flag: EventFlags.WHY, max: EventConstants.SUMMARY_MAX, clears: true },
    { flag: EventFlags.CONTEXT, max: EventConstants.CONTEXT_MAX, clears: true },
    { flag: EventFlags.NEXT, max: EventConstants.SUMMARY_MAX, clears: true },
    { flag: EventFlags.REF, max: EventConstants.REF_MAX, clears: true },
  ];
}

/**
 * Shapes of a secret that must never reach a log line. Best effort: a summary is a label, not a document. Each pattern
 * reads a long line in time in proportion to its length (doctor runs them over whole files); a test times each one.
 * Group 1, in a pattern that has one, is the name, flag or command before the secret: it is kept and the rest replaced.
 * A value that starts with `$`, `<`, `%` or `{`, quoted or not, is a variable or a placeholder, not a secret.
 */
export class EventSecrets {
  static readonly PRIVATE_KEY = /-----BEGIN [A-Z ]{0,64}PRIVATE KEY-----.*/g;
  /** The known token prefixes and shapes, and the credentials a command line, a header or a query carries. */
  static readonly TOKENS: RegExp[] = [
    /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{16,}/g,
    /\bgithub_pat_[A-Za-z0-9_]{16,}/g,
    /\bnpm_[A-Za-z0-9]{16,}/g,
    /\bsk-[A-Za-z0-9_-]{16,}/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{35}/g,
    /\bglpat-[A-Za-z0-9_-]{16,}/g,
    /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g,
    /\bhf_[A-Za-z0-9]{30,}/g,
    /\bdop_v1_[0-9a-f]{64}\b/g,
    /\bshpat_[0-9a-fA-F]{32}\b/g,
    /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
    /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g,
    // A Basic credential is base64 of user:password: it has a digit, a + or a /, a capital inside it, or ends in =; a plain word after "Basic" has none of these.
    /\bBasic\s+(?:(?=[A-Za-z0-9+/]*(?:[0-9+/]|[a-z][A-Z]))[A-Za-z0-9+/]{8,}={0,2}|[A-Za-z0-9+/]{8,}={1,2})/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    // A Bearer credential has a digit, a + / or =, a dot between two characters, or a capital inside it; a plain word of letters ("Bearer authentication", "Bearer authentication.") has none of these. No `i` flag: it would make every pair of letters an inner capital.
    /\b(?:Bearer|bearer|BEARER)\s+(?=[A-Za-z0-9._~+/=-]*(?:[0-9+/=]|[a-z][A-Z]|[A-Za-z0-9]\.[A-Za-z0-9]))[A-Za-z0-9._~+/=-]{8,}/g,
    // Any other scheme of an Authorization header, with its value: the value has a digit, a + / or =, or a capital inside it, so a placeholder or a word does not count. Bearer and Basic are the two patterns above.
    /(\b(?:[Aa]uthorization|AUTHORIZATION)["']?\s{0,8}:\s{0,8})(?![Bb]earer\s|BEARER\s|[Bb]asic\s|BASIC\s)(?:[A-Za-z][A-Za-z0-9_-]{0,31}\s{1,8})?(?!["']?[$<%{])(?=[^\s]{0,511}(?:[0-9+/=]|[a-z][A-Z]))[^\s]{8,512}/g,
    // The cookies of a Cookie or Set-Cookie header, each `name=value` and the attributes after them.
    /(\b(?:[Ss]et-)?(?:[Cc]ookie|COOKIE):\s{0,8})(?!["']?[$<%{])[^\s;=]{1,64}=[^\s;]{1,512}(?:;\s{0,8}[^\s;=]{1,64}(?:=[^\s;]{0,512})?){0,16}/g,
    // The password in the user and password pair given to curl's user flag, in the same command.
    /(\bcurl\s(?:[^|;&]{0,256}?\s)?(?:-u|--user)(?:\s{1,8}|=)?(?!-)["']?[^\s:]{1,128}:)(?![\s-])(?!["']?[$<%{])[^\s]{1,256}/g,
    // The value of `-p` joined to it (`-p` with a space asks for the password) for the MySQL and MariaDB clients.
    /(\b(?:mysql|mysqldump|mysqladmin|mariadb|mariadb-dump)\s(?:[^|;&]{0,256}?\s)?-p)(?![\s-])(?!["']?[$<%{])[^\s]{1,256}/g,
    // The value of `-p`, joined or after a space, for sshpass before the command it wraps, and for a docker, podman or az login.
    /(\bsshpass\s{1,8}(?:-[A-Za-z]\S{0,64}\s{1,8}){0,4}-p(?:\s{1,8})?)(?![\s-])(?!["']?[$<%{])[^\s]{1,256}/g,
    /(\b(?:docker|podman|az)\s{1,8}login\s(?:[^|;&]{0,256}?\s)?-p(?:\s{1,8}|=)?)(?![\s-])(?!["']?[$<%{])[^\s]{1,256}/g,
    // The password flag of redis-cli (`-a`) and sqlcmd (`-P`), after a space.
    /(\bredis-cli\s(?:[^|;&]{0,256}?\s)?-a\s{1,8})(?!-)(?!["']?[$<%{])[^\s]{1,256}/g,
    /(\bsqlcmd\s(?:[^|;&]{0,256}?\s)?-P\s{1,8})(?!-)(?!["']?[$<%{])[^\s]{1,256}/g,
    // The secret key or session token that `aws configure set` writes.
    /(\baws\s{1,8}configure\s{1,8}set\s{1,8}(?:[A-Za-z0-9_-]{1,64}\.)?(?:aws_secret_access_key|aws_session_token)\s{1,8})(?!-)(?!["']?[$<%{])[^\s]{1,256}/g,
    // The value after a flag that names a secret, given with a space; `--name=value` is the assignment.
    /((?:^|\s)--(?:password|passwd|http-password|ftp-password|proxy-password|token|secret|api-key|apikey|auth-token|access-token)\s{1,8})(?!-)(?!["']?[$<%{])[^\s]{1,256}/g,
    // `--key` names many things that are not secret: its value counts when it has a digit, a + or =, or a capital inside it, and is not a path or a file name.
    /((?:^|\s)--key\s{1,8})(?!["']?[$<%{]|[~./-])(?![^\s]{0,251}\.[A-Za-z]{1,4}(?:\s|$))(?=[^\s]{0,255}(?:[0-9+=]|[a-z][A-Z]))[^\s]{8,256}/g,
    // The path of a Slack incoming webhook: the workspace, the channel and the secret.
    /(\bhooks\.slack\.com\/services\/)T[A-Z0-9]{6,32}\/B[A-Z0-9]{6,32}\/[A-Za-z0-9]{16,64}/g,
    // A 40-character AWS secret access key assigned to a name that holds `aws` or `secret`.
    /((?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]{0,64}(?:aws|secret)[A-Za-z0-9_.-]{0,64}["']?\s{0,8}[:=]\s{0,8}["']?)[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/gi,
    // The signature of a shared access URL, `sig=` in its query.
    /([?&]sig=)[A-Za-z0-9%+/=_-]{16,256}/g,
  ];

  /** Long runs that are secrets in a log line but hashes in a lockfile. */
  static readonly HIGH_ENTROPY: RegExp[] = [
    /\b[0-9a-fA-F]{64,}\b/g,
    /(?<![A-Za-z0-9+_])(?=[A-Za-z0-9+]*\d)(?=[A-Za-z0-9+]*[a-z])(?=[A-Za-z0-9+]*[A-Z])[A-Za-z0-9+]{40,}={0,2}/g,
  ];

  /**
   * Credentials inside a URL, up to the `@` before the host: `user:password` (the user may be empty, the password runs to
   * the last `@` before the host; a port and a path are not a password), and a DSN key `<32 hex>`.
   */
  static readonly URL_CREDENTIALS: RegExp[] = [
    /(\/\/)[^\s/@:]{0,128}:(?!\d{1,5}(?:[/?#\s]|$))[^\s]{1,256}?(?=@[^\s/@?#]{1,253}(?:[/:?#\s]|$))/g,
    /(\/\/)[0-9a-fA-F]{32}(?::[0-9a-fA-F]{32})?(?=@)/g,
  ];

  /** Everything `EventText.redact` replaces, in the order it replaces it. */
  static readonly PATTERNS: RegExp[] = [
    EventSecrets.PRIVATE_KEY,
    ...EventSecrets.TOKENS,
    ...EventSecrets.HIGH_ENTROPY,
    ...EventSecrets.URL_CREDENTIALS,
  ];

  /**
   * `name=value`, `name: value` and `"name": "value"` where the name says it is a secret, or has `pw`, `pass` or
   * `passphrase` as a whole part (`DB_PASS`, `pw_x`). A switch value (`true`, `off`, `1`) is not a secret.
   */
  static readonly ASSIGNMENT =
    /["']?(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,64}(?:key|token|secret|password|passwd|pwd|credential)[A-Za-z0-9_.-]{0,64}|(?:[A-Za-z0-9_.-]{0,64}[_.-])?(?:pw|pass|passphrase)(?:[_.-][A-Za-z0-9_.-]{0,64})?)["']?\s{0,8}[:=]\s{0,8}(?!["']?(?:0|1|true|false|yes|no|on|off)(?![A-Za-z0-9_]))("[^"]{0,256}"|'[^']{0,256}'|\S{1,256})/gi;

  /** "the password is hunter2". */
  static readonly SPOKEN =
    /\b((?:password|passwd|passphrase|secret|token|api[ _-]?key)s?)\s{1,8}(?:is|are|was|were)\s{1,8}("[^"]{0,256}"|'[^']{0,256}'|\S{1,256})/gi;
}

/** Whose lines of a transcript count: the main session, or its subagents. */
export class TranscriptSides {
  static readonly MAIN = 'main';
  static readonly SUB = 'sub';
}
