/** What the guard asks Claude Code to do with a flagged command: ask the human, or refuse outright. */
export class GuardDecisions {
  static readonly ASK = 'ask';
  static readonly DENY = 'deny';
}

/** The base rule a write the guards catch falls under: a database write (V-W01-001) or a deploy (V-W01-002). */
export class WriteRules {
  static readonly DATABASE = 'V-W01-001';
  static readonly DEPLOY = 'V-W01-002';
}

/** What a write to a path is judged against: the file itself, a folder removed with what it holds, or a folder written into with names not known. */
export class ProtectedModes {
  static readonly FILE = 'file';
  static readonly REMOVAL = 'removal';
  static readonly FOLDER = 'folder';
  static readonly PUT = 'put';
}

/** How a path passes through a link: one the command made itself, or one that leads nowhere. */
export class LinkPassages {
  static readonly MADE = 'made';
  static readonly DANGLING = 'dangling';
}

export class HookConstants {
  /** `ask` until the transcript shows the guard does not over-fire; a false positive costs one keystroke. */
  static readonly GUARD_DECISION = GuardDecisions.ASK;
  static readonly PRE_TOOL_USE = 'PreToolUse';
  /** Cursor sets it for every hook it runs, including the Claude hooks it imports; Claude Code never does. */
  static readonly CURSOR_PROJECT_DIR_ENV = 'CURSOR_PROJECT_DIR';
  static readonly SUBAGENT_START = 'SubagentStart';
  /** `git` and `gh` queries the guards make; a slow one is dropped and the command passes. */
  static readonly QUERY_TIMEOUT_MS = 5000;
  /** The `git` and `gh` queries one command line may make; past it the guard asks instead of querying on. */
  static readonly MAX_QUERIES = 4;
  /**
   * A blanket stage (`git add -A`, `git commit -a`) asks past this many changed paths. A formatter run once put 152
   * unintended files into one commit; on this repository's develop the median commit touches 7 files and 2.2% touch more than 50.
   */
  static readonly BLANKET_STAGE_PATHS = 50;
  /** The environment variable that makes every guard refuse what it would ask about; the launch environment sets it, the project cannot loosen it. */
  static readonly ENV_ASKS = 'VULCAN_GUARD_ASKS';
  /** The environment variable that makes guard-outside refuse a write outside the project; as `ENV_ASKS`. */
  static readonly ENV_OUTSIDE = 'VULCAN_GUARD_OUTSIDE';
  /** What an answer says when the project (`guard.asks: 'deny'`) holds every ask. */
  static readonly HELD_ASK =
    'This project denies every call that would need a human to confirm it (guard.asks: deny). Nothing was run: hand this to the owner.';

  /** What an answer says when the launch environment (`VULCAN_GUARD_ASKS=deny`) holds every ask. */
  static readonly HELD_ASK_ENV =
    'This session denies every call that would need a human to confirm it (VULCAN_GUARD_ASKS=deny). Nothing was run: hand this to the owner.';

  /** What an answer says when the manifest exists and cannot be read: the hooks cannot tell what the project asked for, so an ask is a deny. */
  static readonly MANIFEST_UNREADABLE =
    'The manifest .agents/local/vulcan.manifest.json exists but cannot be read, so every call that would need a human to confirm it is denied. Nothing was run: the owner repairs the file or runs bun node_modules/.bin/vulcan project sync.';

  /** What an answer says when the project has a config but the local manifest was never written (a clone that did not sync, or one just upgraded): every ask is a deny until `vulcan project sync` runs, and that command passes. */
  static readonly MANIFEST_MISSING =
    'The local manifest .agents/local/vulcan.manifest.json is missing, so the hooks cannot tell what the project asked for and every call that would need a human to confirm it is denied. Nothing was run: run bun node_modules/.bin/vulcan project sync (that command passes), then try again.';

  /**
   * The files the guards read their policy from (the manifest, the config, Claude Code's project and launch settings, the installed package):
   * an agent that can write one can switch a guard off, so guard-outside denies it; the owner changes them by hand or through `vulcan project sync`.
   */
  static readonly PROTECTED_FILES = [
    '.agents/local/vulcan.manifest.json',
    '.agents/atlas.manifest.json',
    // The temporary copy of the descriptor: for atlas of 0.5.0-6 and before it is the committed trust anchor (`atlas.index.keys`, `sources`). Removed in a later release.
    '.agents/vulcan.manifest.json',
    '.configs/vulcan.config.*',
    // A config split into modules keeps them here: each is policy as much as the config file.
    '.configs/vulcan/**',
    '.agents/local/profile.json',
    // The event store and its WAL side files, and the folder of the secrets a transport reads: written by VULCAN only.
    '.agents/local/vulz.db',
    '.agents/local/vulz.db-wal',
    '.agents/local/vulz.db-journal',
    '.agents/local/vulz.db-shm',
    '.agents/local/origin',
    '.agents/local/secrets',
    '.agents/local/secrets/**',
    '.agents/vulcan.local.json',
    '.claude/settings.json',
    '.claude/settings.local.json',
    '.codex/hooks.json',
    '.agents/hooks.json',
    // Everything omp and pi load as code: a file here runs at the next session, and a `tool_call` handler after the guards' can rewrite the input they judged.
    '.omp/extensions/**',
    '.omp/hooks/pre/**',
    '.omp/hooks/post/**',
    '.pi/extensions/**',
    'node_modules/@venizia/vulcan',
    'node_modules/@venizia/vulcan/**',
    // The released copy a project runs its hooks from (`agent.hooksFolder`), with the version it is pinned to.
    '.agents/guard/package.json',
    '.agents/guard/bun.lock',
    '.agents/guard/node_modules',
    '.agents/guard/node_modules/**',
    // Bun's own copy of the package, which the link above points to, and the bin the owner runs.
    'node_modules/.bun/@venizia+vulcan@*',
    'node_modules/.bun/@venizia+vulcan@*/**',
    'node_modules/.bin/vulcan',
  ];

  /** Branches no agent deletes or force-pushes (V-W00-001). */
  static readonly PROTECTED_BRANCHES = new Set(['develop', 'main']);
  /**
   * Where a session's temporary files go by default, from the project root: `ProjectLayout.TMP_DIRECTORY`.
   * Spelt out here because the blocking hooks import nothing that reads the package (a test holds the two equal).
   */
  static readonly PROJECT_TMP = '.agents/tmp';
  /**
   * The scratchpad folder an agent tool offers a session sits under the system temp directory (Claude Code:
   * `/tmp/claude-<uid>/<project>/<session>/scratchpad`), so guard-outside denies a write there instead of asking.
   * The folder itself and everything below it; the tool's sibling folders (`tasks`) are not covered.
   * Only this Linux path is covered; another system's folder was not verified.
   */
  static readonly AGENT_TOOL_SCRATCHPAD_PATTERNS = [
    '/tmp/claude-[0-9]*/*/*/scratchpad',
    '/tmp/claude-[0-9]*/*/*/scratchpad/**',
  ];

  /**
   * Tool-owned stores an agent may write into: package manager caches, the runtime dir for locks, the
   * agent tool's memory. Never a directory on PATH (`~/.bun/bin`) or a file git or a shell runs (`~/.gitconfig`).
   */
  static readonly TOOL_OWNED_PATHS = [
    '$BUN_INSTALL/install/**',
    '~/.bun/install/**',
    '~/.npm/_cacache/**',
    '~/.npm/_logs/**',
    '~/.pnpm-store/**',
    '~/.local/share/pnpm/store/**',
    '~/.yarn/berry/cache/**',
    '~/.yarn/cache/**',
    '$XDG_RUNTIME_DIR/**',
    '$CLAUDE_CONFIG_DIR/projects/*/memory/**',
    '~/.claude/projects/*/memory/**',
    // Plan mode writes its plan file here (Claude Code 2.1.330 reads `plans` under its config folder); the file is Markdown no tool runs.
    '$CLAUDE_CONFIG_DIR/plans/**',
    '~/.claude/plans/**',
    '/dev/null',
    '/dev/stdout',
    '/dev/stderr',
    '/dev/tty',
  ];
}

/** How a shell runs: the text of `-c`, a script file, its standard input, or nothing (`-n` only checks the syntax). */
export class ShellModes {
  static readonly COMMAND = 'command';
  static readonly FILE = 'file';
  static readonly STDIN = 'stdin';
  static readonly CHECK = 'check';
}

/** What the parser reads of one command line at most: a guard that reads more would be slow, and a slow guard is skipped. */
export class ShellBudget {
  static readonly MAX_COMMANDS = 2000;
  static readonly MAX_WORDS = 20_000;
  /** The characters of a line and of every text nested in it, together: a line over it is not read at all. */
  static readonly MAX_CHARS = 100_000;
  /** Quotes, substitutions and arithmetic open inside each other at once: a line deeper than this is not followed. */
  static readonly MAX_NESTING = 64;
}

/** What the shell readers share: the characters that end a word, the nesting depth, the form of a plain variable. */
export class ShellConstants {
  /** What stops an unquoted word. */
  static readonly WORD_END = new Set([' ', '\t', '\n', ';', '|', '&', '<', '>', '(', ')']);
  static readonly MAX_DEPTH = 4;
  /** A variable as the shell takes it with no operator: `$NAME` or `${NAME}`. */
  static readonly VARIABLE = /\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/g;
}

/** The pieces of the write patterns that the table and its compiler share. */
export class WritePatterns {
  /** A verb ends at a blank, a quote or an operator, so `set` is not `set-context`. */
  static readonly VERB_END = String.raw`(?=[\s"';|&)]|$)`;
  /** The rest of one simple command, for a verb that may come anywhere after the program. */
  static readonly REST = String.raw`[^|;&\n]*?`;
}

/** Why the SQL a database client runs cannot be seen. */
export class SQLUnseen {
  static readonly INPUT =
    'writing to a database through SQL that comes from a pipe or a file, which this check cannot see';

  static readonly FILE =
    'writing to a database through a SQL file whose contents this check cannot see';

  static readonly BUILT =
    'writing to a database through SQL built when the command runs, which this check cannot see';
}
