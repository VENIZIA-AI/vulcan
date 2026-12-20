import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import {
  AgentConstants,
  AgentGuardKinds,
  AgentRenderers,
  AgentScopes,
  AgentTable,
  CodexHooks,
  GuardHook,
  HooksFolder,
  HooksGuardStates,
  McpConfig,
} from '../agents/index.ts';
import type { TAgentEntry } from '../agents/index.ts';
import { Fallback } from '../common/fallback.ts';
import { BASE_DIRECTORY } from '../common/index.ts';
import { SyncActions, SyncStatuses } from './common/index.ts';
import type { ISyncAction, TGitTrackState } from './common/index.ts';

const merge = (opts: { entry: TAgentEntry; root: string; text: string | undefined }) => {
  const server = McpConfig.atlasServerEntry({ root: opts.root });

  switch (opts.entry.mcp.renderer) {
    case AgentRenderers.CODEX_TOML: {
      return McpConfig.mergeCodexToml({ text: opts.text, root: opts.root });
    }

    case AgentRenderers.SERVERS: {
      return McpConfig.mergeServers({
        text: opts.text,
        key: 'servers',
        entry: { type: 'stdio', ...server },
      });
    }

    default: {
      return McpConfig.mergeServers({ text: opts.text, key: 'mcpServers', entry: server });
    }
  }
};

export class AgentFiles {
  /** The atlas entry in the agent's own MCP file; an agent on the shared `.mcp.json` needs no file. */
  private static planAgentMcp(opts: { root: string; entry: TAgentEntry }): ISyncAction[] {
    if (opts.entry.mcp.scope !== AgentScopes.PROJECT) {
      return [];
    }

    const path = join(opts.root, opts.entry.mcp.path);
    const text = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const merged = merge({ entry: opts.entry, root: opts.root, text });

    if (!merged.ok) {
      return [
        SyncActions.skipped({
          path,
          note: `${merged.reason} - left untouched; fix it, then re-run sync`,
        }),
      ];
    }

    if (!merged.changed) {
      return [{ path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    if (
      text !== undefined &&
      AgentFiles.isTracked({ root: opts.root, path: opts.entry.mcp.path })
    ) {
      return [
        SyncActions.skipped({
          path,
          note: `tracked by git - left alone; add the atlas server by hand: bun ${join(opts.root, 'node_modules', '.bin', 'vulcan')} x atlas mcp --root ${opts.root}`,
        }),
      ];
    }

    return [SyncActions.write({ path, existing: text, content: merged.text })];
  }

  /**
   * The root `.mcp.json` the chosen agents of the shared scope read: the canonical atlas entry, merged
   * into what is there. A file git tracks belongs to the project, not to this machine: it is never
   * rewritten (the doctor says how to hand it over).
   */
  private static planSharedMcp(opts: { root: string }): ISyncAction[] {
    const path = join(opts.root, AgentConstants.SHARED_MCP_FILE);
    const text = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const merged = McpConfig.mergeServers({
      text,
      key: 'mcpServers',
      entry: McpConfig.canonicalAtlasEntry(),
    });

    if (!merged.ok) {
      return [
        SyncActions.skipped({
          path,
          note: `${merged.reason} - left untouched; fix it, then re-run sync`,
        }),
      ];
    }

    if (
      !merged.changed ||
      (text !== undefined &&
        AgentFiles.isTracked({ root: opts.root, path: AgentConstants.SHARED_MCP_FILE }))
    ) {
      return [{ path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    return [
      {
        path,
        status: text === undefined ? SyncStatuses.CREATED : SyncStatuses.REPLACED,
        apply: () => {
          return writeFileSync(path, merged.text);
        },
      },
    ];
  }

  /**
   * The guard extension of an agent that takes one (omp, pi): the shipped template, copied into the folder the
   * agent loads extensions from. A file that does not start with sync's marker is the user's own, and a file
   * git tracks belongs to the project: both are left alone and the line says so.
   */
  private static planGuardExtension(opts: {
    root: string;
    entry: TAgentEntry;
    hooksFolder?: string | undefined;
  }): ISyncAction[] {
    if (opts.entry.guards === null) {
      return [];
    }

    const path = join(opts.root, opts.entry.guards.path);
    const text = HooksFolder.rewrite({
      text: readFileSync(join(BASE_DIRECTORY, AgentConstants.GUARD_EXTENSION_TEMPLATE), 'utf8'),
      hooksFolder: opts.hooksFolder,
    });
    const before = existsSync(path) ? readFileSync(path, 'utf8') : undefined;

    if (before === text) {
      return [{ path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    // The pinned package has no `guard.ts` yet: the copy that is there keeps running the guards it ran; the new one would deny every call.
    if (
      before !== undefined &&
      before.startsWith(AgentConstants.GUARD_EXTENSION_MARKER) &&
      HooksFolder.hasGuard({ root: opts.root, hooksFolder: opts.hooksFolder }) ===
        HooksGuardStates.NO
    ) {
      return [
        {
          path,
          status: SyncStatuses.UNCHANGED,
          note: 'kept: the pinned package has no guard.ts; pin a release that has it, then run sync',
          apply: SyncActions.noChange,
        },
      ];
    }

    if (before !== undefined && !before.startsWith(AgentConstants.GUARD_EXTENSION_MARKER)) {
      return [
        SyncActions.skipped({
          path,
          note: `a file of your own is there - left alone; copy node_modules/@venizia/vulcan/base/${AgentConstants.GUARD_EXTENSION_TEMPLATE} over it to add the guards`,
        }),
      ];
    }

    if (
      before !== undefined &&
      AgentFiles.isTracked({ root: opts.root, path: opts.entry.guards.path })
    ) {
      return [
        SyncActions.skipped({
          path,
          note: 'tracked by git - left alone; copy the shipped extension over it to update the guards',
        }),
      ];
    }

    return [SyncActions.write({ path, existing: before, content: text })];
  }

  /**
   * The guard hook in an agent's hooks file (Antigravity): one entry under a key of VULCAN's own, merged into
   * what is there, every other hook left as written. A file that is not JSON, or that git tracks, is left alone.
   */
  private static planGuardHooksJSON(opts: {
    root: string;
    entry: TAgentEntry;
    hooksFolder?: string | undefined;
    hasEvents?: boolean;
  }): ISyncAction[] {
    if (opts.entry.guards === null) {
      return [];
    }

    const path = join(opts.root, opts.entry.guards.path);
    const text = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const merged =
      opts.entry.guards.kind === AgentGuardKinds.CODEX_HOOKS
        ? CodexHooks.merge({ text, hooksFolder: opts.hooksFolder })
        : GuardHook.merge({ text, hooksFolder: opts.hooksFolder, hasEvents: opts.hasEvents });

    if (!merged.ok) {
      return [
        SyncActions.skipped({
          path,
          note: `${merged.reason} - left untouched; fix it, then re-run sync`,
        }),
      ];
    }

    // A hooks file agy ignores whole is still written (the entry works once the owner mends the other one) and says why it does not run yet.
    const note =
      merged.problems.length === 0
        ? undefined
        : `agy ignores this whole file until it is mended: ${merged.problems.join('; ')}`;

    if (!merged.changed) {
      return [
        {
          path,
          status: SyncStatuses.UNCHANGED,
          apply: SyncActions.noChange,
          ...(note === undefined ? {} : { note }),
        },
      ];
    }

    if (
      text !== undefined &&
      AgentFiles.isTracked({ root: opts.root, path: opts.entry.guards.path })
    ) {
      return [
        SyncActions.skipped({
          path,
          note: 'tracked by git - left alone; add the VULCAN guard hook by hand (see the hooks reference)',
        }),
      ];
    }

    return [
      SyncActions.write({
        path,
        existing: text,
        content: merged.text,
        ...(note === undefined ? {} : { note }),
      }),
    ];
  }

  /**
   * The events extension: the shipped template, written when `events.hooks.use` is on and taken back when it is off. A file that does not
   * start with sync's marker is the user's own, and a file git tracks belongs to the project: both are left alone.
   */
  private static planEventsExtension(opts: {
    root: string;
    entry: TAgentEntry;
    hooksFolder?: string | undefined;
    hasEvents?: boolean;
  }): ISyncAction[] {
    const relative = AgentTable.eventsExtensionOf({ entry: opts.entry });

    if (relative === undefined) {
      return [];
    }

    const path = join(opts.root, relative);
    const before = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const isOurs = before?.startsWith(AgentConstants.GUARD_EXTENSION_MARKER) === true;

    if (opts.hasEvents !== true) {
      return before === undefined || !isOurs
        ? []
        : AgentFiles.isTracked({ root: opts.root, path: relative })
          ? [SyncActions.skipped({ path, note: 'tracked by git - left alone' })]
          : [
              {
                path,
                status: SyncStatuses.REMOVED,
                apply: () => {
                  return rmSync(path, { force: true });
                },
              },
            ];
    }

    const text = HooksFolder.rewrite({
      text: readFileSync(join(BASE_DIRECTORY, AgentConstants.EVENTS_EXTENSION_TEMPLATE), 'utf8'),
      hooksFolder: opts.hooksFolder,
    });

    if (before === text) {
      return [{ path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    if (before !== undefined && !isOurs) {
      return [
        SyncActions.skipped({
          path,
          note: `a file of your own is there - left alone; copy node_modules/@venizia/vulcan/base/${AgentConstants.EVENTS_EXTENSION_TEMPLATE} over it to log the events`,
        }),
      ];
    }

    if (before !== undefined && AgentFiles.isTracked({ root: opts.root, path: relative })) {
      return [
        SyncActions.skipped({
          path,
          note: 'tracked by git - left alone; copy the shipped extension over it to update the events',
        }),
      ];
    }

    return [SyncActions.write({ path, existing: before, content: text })];
  }

  private static planAgentGuards(opts: {
    root: string;
    entry: TAgentEntry;
    hooksFolder?: string | undefined;
    hasEvents?: boolean;
  }): ISyncAction[] {
    return opts.entry.guards?.kind === AgentGuardKinds.HOOKS_JSON ||
      opts.entry.guards?.kind === AgentGuardKinds.CODEX_HOOKS
      ? AgentFiles.planGuardHooksJSON(opts)
      : AgentFiles.planGuardExtension(opts);
  }

  /**
   * What git says of a path: `tracked` (exit 0), `untracked` (exit 1), or `unknown` when git failed (exit 128: not a
   * repository, a broken index) or could not run. A caller that deletes asks for `untracked`, never for "not tracked".
   */
  static trackState(opts: { root: string; path: string }): TGitTrackState {
    return Fallback.of({
      read: () => {
        const { exitCode } = Bun.spawnSync(['git', 'ls-files', '--error-unmatch', opts.path], {
          cwd: opts.root,
          stdout: 'ignore',
          stderr: 'ignore',
        });

        return exitCode === 0 ? 'tracked' : exitCode === 1 ? 'untracked' : 'unknown';
      },
      orElse: 'unknown',
    });
  }

  /**
   * Whether git would find a repository for `root`: `GIT_DIR` is set, or a `.git` entry (a folder, or the file of a
   * worktree) is in `root` or above it, below any `GIT_CEILING_DIRECTORIES`. Decided without running git, so a broken repository still counts as one.
   */
  static isRepository(opts: { root: string }): boolean {
    if (process.env.GIT_DIR !== undefined) {
      return true;
    }

    const ceilings = (process.env.GIT_CEILING_DIRECTORIES ?? '').split(delimiter);

    for (let dir = opts.root; ; dir = dirname(dir)) {
      if (existsSync(join(dir, '.git'))) {
        return true;
      }

      // Git never climbs into a ceiling folder, nor above the root of the file system.
      if (dirname(dir) === dir || ceilings.includes(dirname(dir))) {
        return false;
      }
    }
  }

  /** A file git tracks cannot be hidden by an exclude entry, and a per-developer edit would show as a diff. */
  static isTracked(opts: { root: string; path: string }): boolean {
    return AgentFiles.trackState(opts) === 'tracked';
  }

  /** The MCP files and guard files of every chosen agent, in table order; the shared `.mcp.json` once, at its first reader. */
  static plan(opts: {
    root: string;
    agents: string[];
    hooksFolder?: string | undefined;
    /** `events.hooks.use`: Antigravity's hooks file gets the events entry. */
    hasEvents?: boolean;
  }): ISyncAction[] {
    let sharedPlanned = false;

    return AgentTable.read()
      .filter((entry) => {
        return opts.agents.includes(entry.id);
      })
      .flatMap((entry) => {
        const wiring = {
          root: opts.root,
          entry,
          hooksFolder: opts.hooksFolder,
          ...(opts.hasEvents === undefined ? {} : { hasEvents: opts.hasEvents }),
        };
        const guards = [
          ...AgentFiles.planAgentGuards(wiring),
          ...AgentFiles.planEventsExtension(wiring),
        ];

        if (entry.mcp.scope === AgentScopes.PROJECT) {
          return [...AgentFiles.planAgentMcp({ root: opts.root, entry }), ...guards];
        }

        if (sharedPlanned) {
          return guards;
        }

        sharedPlanned = true;

        return [...AgentFiles.planSharedMcp({ root: opts.root }), ...guards];
      });
  }

  /** One line per note of a chosen agent (a trust prompt only the user can answer). */
  static agentNotes(opts: { agents: string[] }): { agent: string; note: string }[] {
    return AgentTable.read()
      .filter((entry) => {
        return opts.agents.includes(entry.id);
      })
      .flatMap((entry) => {
        return entry.notes.map((note) => {
          return { agent: entry.id, note };
        });
      });
  }
}
