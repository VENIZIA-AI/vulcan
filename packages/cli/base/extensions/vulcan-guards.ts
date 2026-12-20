// Written by `vulcan project sync` for omp and pi; sync rewrites it, so change the guards, not this file.
//
// VULCAN's guards for an agent that takes an extension instead of Claude Code's hook commands. Before each
// tool call it runs ONE guard process (node_modules/@venizia/vulcan/base/hooks/guard.ts omp), with a
// Claude-shaped event on stdin, and turns the answer into this agent's: `deny` blocks, `ask` asks the owner
// (and blocks when there is no UI to ask). The guards, the held rule and a guard that fails after it started
// are the process's. What this file decides is the tier 1 case, where the process could not run (no install,
// no bun, a crash, a timeout, an answer that is not JSON): the call is blocked, bar a bare `bun install` or
// `vulcan project sync`, the way to repair it. A covered call whose command or path cannot be read asks, and
// is blocked where every ask is held (guard.asks: deny, VULCAN_GUARD_ASKS=deny, an unreadable manifest).
// Only node: modules are imported, so any host that loads TypeScript can load it.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

class Tools {
  static readonly BASH = 'bash';
  static readonly WRITE = 'write';
  static readonly EDIT = 'edit';
}

/**
 * The tools of omp 19.0.1 (read from a real session) that cannot change anything: they pass, as Claude Code's `WebSearch` does (no guard
 * covers a network read on any agent). Every other tool, one this list has not seen included, asks the owner (a held ask denies it): a tool
 * that writes, runs code or starts an agent and is not `bash`, `write` or `edit` would otherwise pass unchecked. A new tool of the host asks
 * until its name is added here. The same file runs on pi, whose tool list was not probed, so a pi tool not named here asks too.
 */
class SafeTools {
  static readonly NAMES = ['read', 'glob', 'grep', 'find', 'web_search', 'wait', 'todo', 'goal'];

  /**
   * The tools of VULCAN's own atlas server, by the exact names omp gives MCP tools (`mcp__<server>_<tool>`): they only read. A name test, not a
   * prefix test, because a prefix would also pass a server called `atlas_x`. Every other MCP tool asks. A test holds this list equal to the tools
   * atlas registers (what `vulcan atlas tools` lists).
   */
  static readonly ATLAS = [
    'search',
    'get',
    'symbol',
    'version',
    'changes',
    'migrate',
    'presets',
  ].map((tool) => {
    return `mcp__atlas_${tool}`;
  });
}

class Answers {
  static readonly ALLOW = 'allow';
  static readonly ASK = 'ask';
  static readonly DENY = 'deny';
}

interface IToolEvent {
  toolName: string;
  input: Record<string, unknown>;
}

interface IToolContext {
  cwd: string;
  hasUI: boolean;
  ui: { confirm: (title: string, message: string) => Promise<boolean> };
}

interface IBlock {
  block: boolean;
  reason: string;
}

interface IHost {
  on: (
    event: 'tool_call',
    handler: (event: IToolEvent, context: IToolContext) => Promise<IBlock | undefined>,
  ) => unknown;
}

interface IAnswer {
  decision: string;
  reason: string;
}

// One literal, so `agent.hooksFolder` can switch it when sync copies this file (`HooksFolder.rewrite`).
const PACKAGE_DIRECTORY = 'node_modules/@venizia/vulcan';

const HOOKS_DIRECTORY = join(PACKAGE_DIRECTORY, 'base', 'hooks');

const CAP_MS = 30_000;

/** The deadline of the guard process; `VULCAN_GUARD_DEADLINE_MS`, a positive integer, may only shorten it (a timeout denies the call). */
const TIMEOUT_MS = /^[1-9][0-9]*$/.test(process.env.VULCAN_GUARD_DEADLINE_MS ?? '')
  ? Math.min(Number(process.env.VULCAN_GUARD_DEADLINE_MS), CAP_MS)
  : CAP_MS;

/** The variables a guard does not inherit: a copy of `src/hooks/loader-environment.ts` (this file imports only node: modules); a test holds them equal. */
class LoaderNames {
  static readonly WHOLE = ['BUN_OPTIONS', 'NODE_OPTIONS'];
  static readonly PREFIXES = ['BUN_CONFIG_', 'BUN_INSPECT'];
}

const withoutLoaderNames = (opts: {
  env: Record<string, string | undefined>;
}): Record<string, string | undefined> => {
  return Object.fromEntries(
    Object.entries(opts.env).filter(([name]) => {
      return (
        !LoaderNames.WHOLE.includes(name) &&
        !LoaderNames.PREFIXES.some((prefix) => {
          return name.startsWith(prefix);
        })
      );
    }),
  );
};

/** The commands that pass while the install is missing or out of step: they are how it is repaired (`bun install`, `vulcan project sync`). */
const REPAIR =
  /^\s*(bun (install|i)( (--frozen-lockfile|--production|-p|--no-save|--ignore-scripts|--force|--verbose|--silent))*|bun node_modules\/\.bin\/vulcan project sync( --?[a-z][a-z-]*( [\w./@-]+)?)*)\s*$/;

const MANIFEST_FILE = join('.agents', 'local', 'vulcan.manifest.json');

const HELD_ASK =
  'Every call that would need a human to confirm it is denied here (guard.asks: deny, VULCAN_GUARD_ASKS=deny, or a manifest that cannot be read). Nothing was run: hand this to the owner.';

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/** The project root: the nearest folder at or above `cwd` that has the package installed, else `cwd`. */
const rootOf = (opts: { cwd: string }): string => {
  let directory = opts.cwd;

  for (;;) {
    if (existsSync(join(directory, HOOKS_DIRECTORY))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      return opts.cwd;
    }

    directory = parent;
  }
};

/**
 * Whether every ask is a deny in the project at `root`: the launch environment says `VULCAN_GUARD_ASKS=deny`, the manifest sets
 * `guard.asks` to `deny`, or the manifest exists and cannot be read. No manifest in a project that has a config is held too; no config at all means asks stay asks.
 */
const isHeldIn = (opts: { root: string }): boolean => {
  if (process.env.VULCAN_GUARD_ASKS === Answers.DENY) {
    return true;
  }

  const file = join(opts.root, MANIFEST_FILE);

  if (!existsSync(file)) {
    // A project with a config and no local manifest is a clone that did not sync: held like an unreadable manifest.
    try {
      return readdirSync(join(opts.root, '.configs')).some((name) => {
        return name.startsWith('vulcan.config.');
      });
      // eslint-disable-next-line @venizia/no-silent-catch -- no .configs folder means no config; a guard speaks only its protocol
    } catch {
      return false;
    }
  }

  try {
    const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const guard = isRecord(manifest) ? manifest.guard : undefined;

    return !isRecord(manifest) || (isRecord(guard) && guard.asks === Answers.DENY);
    // eslint-disable-next-line @venizia/no-silent-catch -- a manifest that exists and cannot be read holds every ask; a guard speaks only its protocol
  } catch {
    return true;
  }
};

/** The event Claude Code sends: snake_case keys on the wire, written through string-literal keys. */
const wireEventOf = (opts: {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
}): Record<string, unknown> => {
  return Object.fromEntries([
    ['tool_name', opts.tool],
    ['tool_input', opts.input],
    ['cwd', opts.cwd],
  ]);
};

/**
 * The event as Claude Code would send it, or `undefined` when a covered tool's command or path is missing or not text, or a bash `cwd` is not text.
 * The call's folder goes in as the payload's `cwd`, the way Claude's payload carries it: omp runs a `bash` call in its own `cwd` argument when it has
 * one, and resolves a relative `write` or `edit` path against the session folder (`session`), not against the project root.
 */
const claudeEventOf = (opts: {
  event: IToolEvent;
  session: string;
}): Record<string, unknown> | undefined => {
  const { event, session } = opts;
  const path = event.input.path ?? event.input.file_path;
  const argument = event.input.cwd;

  if (event.toolName === Tools.BASH && typeof event.input.command === 'string') {
    if (argument !== undefined && argument !== null && typeof argument !== 'string') {
      return undefined;
    }

    return wireEventOf({
      tool: 'Bash',
      input: Object.fromEntries([['command', event.input.command]]),
      cwd: typeof argument === 'string' && argument !== '' ? resolve(session, argument) : session,
    });
  }

  if (event.toolName === Tools.WRITE && typeof path === 'string') {
    return wireEventOf({
      tool: 'Write',
      input: Object.fromEntries([
        ['file_path', resolve(session, path)],
        ['content', event.input.content],
      ]),
      cwd: session,
    });
  }

  if (event.toolName === Tools.EDIT && typeof path === 'string') {
    return wireEventOf({
      tool: 'Edit',
      input: Object.fromEntries([['file_path', resolve(session, path)]]),
      cwd: session,
    });
  }

  return undefined;
};

/** The decision in the process's stdout: `{"decision":"allow"}` or `hookSpecificOutput.permissionDecision` of `deny` or `ask`; `undefined` for anything else (empty output included), which is tier 1. */
const answerOf = (opts: { stdout: string }): IAnswer | undefined => {
  try {
    const parsed: unknown = JSON.parse(opts.stdout);

    if (isRecord(parsed) && parsed.decision === Answers.ALLOW) {
      return { decision: Answers.ALLOW, reason: '' };
    }

    const output = isRecord(parsed) ? parsed.hookSpecificOutput : undefined;
    const decision = isRecord(output) ? output.permissionDecision : undefined;
    const reason = isRecord(output) ? output.permissionDecisionReason : undefined;

    return decision === Answers.DENY || decision === Answers.ASK
      ? { decision, reason: typeof reason === 'string' ? reason : '' }
      : undefined;
    // eslint-disable-next-line @venizia/no-silent-catch -- an answer that is not JSON is the caller's tier 1 case; a guard speaks only its protocol
  } catch {
    return undefined;
  }
};

/** Tier 1: the process could not run, so nothing was checked and the call is blocked, bar a repair line. */
const unavailableOf = (opts: {
  tool: string;
  input: Record<string, unknown>;
  why: string;
}): IAnswer => {
  const command = opts.input.command;
  const isRepair = opts.tool === Tools.BASH && typeof command === 'string' && REPAIR.test(command);

  return isRepair
    ? { decision: Answers.ALLOW, reason: '' }
    : { decision: Answers.DENY, reason: `VULCAN guards unavailable: ${opts.why}` };
};

/** What the guards say about one tool call: `deny`, `ask` (the owner decides) or `allow`. */
const verdictOf = (opts: { event: IToolEvent; cwd: string }): IAnswer => {
  const { event } = opts;
  const root = rootOf({ cwd: opts.cwd });

  if (![Tools.BASH, Tools.WRITE, Tools.EDIT].includes(event.toolName)) {
    if (SafeTools.NAMES.includes(event.toolName) || SafeTools.ATLAS.includes(event.toolName)) {
      return { decision: Answers.ALLOW, reason: '' };
    }

    const reason = `VULCAN guards do not know the tool '${event.toolName}', so this call was not checked (it may change files, run code or start an agent). Confirm only if the owner asked for exactly this.`;

    return isHeldIn({ root })
      ? { decision: Answers.DENY, reason: `${reason}\n\n${HELD_ASK}` }
      : { decision: Answers.ASK, reason };
  }

  const claudeEvent = claudeEventOf({ event, session: opts.cwd });

  if (claudeEvent === undefined) {
    const reason = `VULCAN guard could not read the ${event.toolName === Tools.BASH ? 'command or cwd' : 'path'} of this ${event.toolName} call, so it was not checked (the tool's arguments may have changed). Confirm only if the owner asked for exactly this.`;

    return isHeldIn({ root })
      ? { decision: Answers.DENY, reason: `${reason}\n\n${HELD_ASK}` }
      : { decision: Answers.ASK, reason };
  }

  const script = join(root, HOOKS_DIRECTORY, 'guard.ts');

  if (!existsSync(script)) {
    return unavailableOf({
      tool: event.toolName,
      input: event.input,
      why: existsSync(join(root, PACKAGE_DIRECTORY, 'package.json'))
        ? 'guard.ts is not in the installed package; run bun node_modules/.bin/vulcan project sync'
        : 'guard.ts is missing; finish bun install',
    });
  }

  // bun reads `.env` and `bunfig.toml` from the working directory: a file an agent writes there (a `VULCAN_GUARDS=off`, a preload) must not reach a guard.
  const result = spawnSync('bun', ['--no-env-file', '--config=/dev/null', script, 'omp'], {
    input: JSON.stringify(claudeEvent),
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    env: { ...withoutLoaderNames({ env: process.env }), CLAUDE_PROJECT_DIR: root },
  });

  if (result.error !== undefined && 'code' in result.error && result.error.code === 'ENOENT') {
    return unavailableOf({
      tool: event.toolName,
      input: event.input,
      why: 'bun is not on PATH: put bun on PATH',
    });
  }

  if (result.error !== undefined || result.status !== 0) {
    const why = result.error?.message ?? result.stderr.trim().split('\n').pop() ?? '';

    return unavailableOf({
      tool: event.toolName,
      input: event.input,
      why: `guard.ts crashed or timed out: ${why}`,
    });
  }

  return (
    answerOf({ stdout: result.stdout }) ??
    unavailableOf({
      tool: event.toolName,
      input: event.input,
      why: 'guard.ts printed something that is not an answer',
    })
  );
};

/** Asks the owner when there is a UI to ask; without one the call is blocked, never let through. */
const askOwner = async (opts: {
  context: IToolContext;
  reason: string;
}): Promise<IBlock | undefined> => {
  if (!opts.context.hasUI) {
    return { block: true, reason: `${opts.reason}\n(no UI to confirm in: hand this to the owner)` };
  }

  const confirmed = await opts.context.ui.confirm('VULCAN guard', opts.reason);

  return confirmed ? undefined : { block: true, reason: 'declined by the owner' };
};

export default function vulcanGuards(host: IHost): void {
  host.on('tool_call', async (event, context) => {
    const verdict = verdictOf({ event, cwd: context.cwd });

    if (verdict.decision === Answers.DENY) {
      return { block: true, reason: verdict.reason };
    }

    return verdict.decision === Answers.ASK
      ? askOwner({ context, reason: verdict.reason })
      : undefined;
  });
}
