import { ConstClass } from '../../common/types.ts';

/** Where an agent reads the atlas MCP entry: the committed root `.mcp.json`, or a file of its own. */
export class AgentScopes extends ConstClass {
  static readonly PROJECT = 'project';
  static readonly SHARED = 'shared';
}

/** Why an agent's list was chosen: a flag, the local file, the config, the question, or the default. */
export class AgentSources {
  static readonly FLAG = 'flag';
  static readonly LOCAL = 'local';
  static readonly CONFIG = 'config';
  static readonly ASKED = 'asked';
  static readonly DEFAULT = 'default';
}

/** What taking an entry out of an agent's file found: it was not there, or it was and is gone. */
export class RemoveOutcomes {
  static readonly ABSENT = 'absent';
  static readonly REMOVED = 'removed';
}

/** How a guard reaches an agent that has no Claude-style hook commands: a file the agent loads. */
export class AgentGuardKinds extends ConstClass {
  static readonly EXTENSION = 'extension';
  /** A hooks file that names a command: Antigravity's `.agents/hooks.json`. */
  static readonly HOOKS_JSON = 'hooks-json';
  /** Codex's `.codex/hooks.json`: `hooks.PreToolUse` is a list of matcher entries. */
  static readonly CODEX_HOOKS = 'codex-hooks';
}

/** Whether the installed package has the one guard process: `YES`, `NO` (an older release without `base/hooks/guard.ts`) or `ABSENT` (no package at all). */
export class HooksGuardStates extends ConstClass {
  static readonly YES = 'yes';
  static readonly NO = 'no';
  static readonly ABSENT = 'absent';
}

/** One value of `HooksGuardStates`. */
export type THooksGuardState =
  | typeof HooksGuardStates.YES
  | typeof HooksGuardStates.NO
  | typeof HooksGuardStates.ABSENT;

/** The file formats an agent's MCP entry is written in. */
export class AgentRenderers extends ConstClass {
  static readonly MCP_SERVERS = 'mcpServers';
  static readonly SERVERS = 'servers';
  static readonly CODEX_TOML = 'codex-toml';
}

export class AgentConstants {
  /** The one per-developer file, gitignored with `.agents/local/`: the owner's profile and, in the same file, this machine's `agents`, `board`, `local` and `events` keys. `sync` writes `agents`; a person may add the others by hand, and `sync` keeps them. */
  static readonly LOCAL_FILE = '.agents/local/profile.json';
  /** The file of the releases before 0.5.0 that held those keys; read for one release, and `sync` moves its keys into `LOCAL_FILE`. */
  static readonly LEGACY_LOCAL_FILE = '.agents/vulcan.local.json';
  static readonly LOCAL_SCHEMA_VERSION = 1;
  static readonly FLAG = '--agents';
  static readonly LIST = 'list';
  static readonly NONE = 'none';
  /** The shared MCP file `claude`, `omp` and `copilot-cli` all read. */
  static readonly SHARED_MCP_FILE = '.mcp.json';
  static readonly DEFAULT_AGENT = 'claude';
  static readonly EXAMPLE_LIST = 'claude,omp';
  /** The extension template sync copies for an agent whose `guards` kind is `extension`, under the package's base. */
  static readonly GUARD_EXTENSION_TEMPLATE = 'extensions/vulcan-guards.ts';
  /** The events extension of omp: written beside the guard extension when `events.hooks.use` is on. */
  static readonly EVENTS_EXTENSION_TEMPLATE = 'extensions/vulcan-events.ts';
  static readonly EVENTS_EXTENSION_FILE = 'vulcan-events.ts';
  /** The one agent whose events extension is written: omp's events were probed (19.0.1); pi's were not. */
  static readonly EVENTS_EXTENSION_AGENT = 'omp';
  /** The first line of the template: a file that starts with it is sync's, to rewrite or remove. */
  static readonly GUARD_EXTENSION_MARKER = '// Written by `vulcan project sync`';
}

/** Which file the move of the local choices could not read. */
export class LocalMigrationFailures {
  static readonly OLD = 'old';
  static readonly PROFILE = 'profile';
}
