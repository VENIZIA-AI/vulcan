import { Fallback } from '../common/fallback.ts';
import {
  existsSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  AgentConstants,
  AgentGuardKinds,
  AgentRenderers,
  AgentScopes,
  AgentTable,
  RemoveOutcomes,
  McpConfig,
  CodexHooks,
  GuardHook,
} from '../agents/index.ts';
import type { TAgentEntry } from '../agents/index.ts';
import { AgentFiles } from './agent-files.ts';
import { BASE_DIRECTORY, BaseDirectory, ProjectFileReader } from '../common/index.ts';
import { SyncActions, SyncConstants, SyncLinks, SyncStatuses } from './common/index.ts';
import type { ISyncAction } from './common/index.ts';
import { ProjectSettings } from './settings.ts';

/** Parents sync may delete once empty: its own agent folders, never `.agents` or the project. */
const OWN_FOLDERS = new Set(['.cursor', '.codex', '.pi', '.omp', '.vscode', '.claude']);

const removeIfEmpty = (opts: { path: string }): void => {
  // A folder that cannot be removed stays; it is the user's to clean.
  // A folder that cannot be removed stays; it is the user's to clean.
  Fallback.of({
    read: () => {
      if (existsSync(opts.path) && readdirSync(opts.path).length === 0) {
        rmdirSync(opts.path);
      }
    },
    orElse: undefined,
  });
};

/** A skill link sync made: a symlink into the shipped skills, stable or in the package, or into `.agents/skills`. */
const isSkillLink = (opts: { root: string; path: string }): boolean => {
  if (!SyncLinks.isSymlink({ path: opts.path })) {
    return false;
  }

  const target = readlinkSync(opts.path);
  const shipped = [
    join(BaseDirectory.stableOf(opts), SyncConstants.SKILLS_DIRECTORY),
    join(BASE_DIRECTORY, SyncConstants.SKILLS_DIRECTORY),
    join(opts.root, '.agents', SyncConstants.SKILLS_DIRECTORY),
  ];

  return shipped.some((directory) => {
    return target === directory || target.startsWith(`${directory}/`);
  });
};

const removeFile = (opts: { path: string; note?: string; parent?: string }): ISyncAction => {
  return {
    path: opts.path,
    status: SyncStatuses.REMOVED,
    note: opts.note,
    apply: () => {
      rmSync(opts.path, { force: true });

      if (opts.parent !== undefined) {
        removeIfEmpty({ path: opts.parent });
      }
    },
  };
};

/**
 * The root `.mcp.json`, once no remaining agent reads it: sync's own atlas entry is taken out (the file
 * goes when nothing else is in it). A file git tracks is the project's, and an entry the user changed
 * is theirs: both are left, and the line says so.
 */
const planSharedMcpRemoval = (opts: { root: string }): ISyncAction[] => {
  const path = join(opts.root, AgentConstants.SHARED_MCP_FILE);

  if (!existsSync(path)) {
    return [];
  }

  const removed = McpConfig.removeEntry({ text: readFileSync(path, 'utf8'), key: 'mcpServers' });

  if (!removed.ok) {
    return [
      { path, status: SyncStatuses.SKIPPED, note: removed.reason, apply: SyncActions.noChange },
    ];
  }

  if (removed.outcome === RemoveOutcomes.ABSENT) {
    return [];
  }

  if (AgentFiles.isTracked({ root: opts.root, path: AgentConstants.SHARED_MCP_FILE })) {
    return [
      {
        path,
        status: SyncStatuses.SKIPPED,
        note: 'tracked by git - left alone',
        apply: SyncActions.noChange,
      },
    ];
  }

  return removed.text === undefined
    ? [removeFile({ path })]
    : [
        {
          path,
          status: SyncStatuses.REPLACED,
          note: 'the atlas entry taken out',
          apply: () => {
            return writeFileSync(path, removed.text ?? '');
          },
        },
      ];
};

/** VULCAN's entry taken out of a hooks file; the file goes when nothing else is in it. */
const planGuardHookRemoval = (opts: {
  root: string;
  path: string;
  relative: string;
  kind: string;
}): ISyncAction[] => {
  if (!existsSync(opts.path)) {
    return [];
  }

  const text = readFileSync(opts.path, 'utf8');
  const removed =
    opts.kind === AgentGuardKinds.CODEX_HOOKS
      ? CodexHooks.remove({ text })
      : GuardHook.remove({ text });
  const folder = dirname(opts.path);
  const parent = OWN_FOLDERS.has(basename(folder)) ? folder : undefined;

  if (!removed.ok) {
    return [
      {
        path: opts.path,
        status: SyncStatuses.SKIPPED,
        note: removed.reason,
        apply: SyncActions.noChange,
      },
    ];
  }

  if (removed.outcome === RemoveOutcomes.ABSENT) {
    return [];
  }

  if (AgentFiles.isTracked({ root: opts.root, path: opts.relative })) {
    return [
      {
        path: opts.path,
        status: SyncStatuses.SKIPPED,
        note: 'tracked by git - left alone',
        apply: SyncActions.noChange,
      },
    ];
  }

  return removed.text === undefined
    ? [removeFile({ path: opts.path, parent })]
    : [
        {
          path: opts.path,
          status: SyncStatuses.REPLACED,
          note: 'the VULCAN guard hook taken out',
          apply: () => {
            return writeFileSync(opts.path, removed.text ?? '');
          },
        },
      ];
};

/** A file sync wrote for an agent that takes extensions, taken back with its folders once they are empty; a file of the user's stays. */
const planExtensionFileRemoval = (opts: { root: string; relative: string }): ISyncAction[] => {
  const path = join(opts.root, opts.relative);

  if (
    !existsSync(path) ||
    !readFileSync(path, 'utf8').startsWith(AgentConstants.GUARD_EXTENSION_MARKER)
  ) {
    return [];
  }

  if (AgentFiles.isTracked({ root: opts.root, path: opts.relative })) {
    return [
      {
        path,
        status: SyncStatuses.SKIPPED,
        note: 'tracked by git - left alone',
        apply: SyncActions.noChange,
      },
    ];
  }

  return [
    {
      path,
      status: SyncStatuses.REMOVED,
      apply: () => {
        rmSync(path, { force: true });

        // The folders the file sat in, innermost first, up to and including the agent's own folder.
        let directory = dirname(path);

        while (directory.startsWith(`${opts.root}/`)) {
          removeIfEmpty({ path: directory });

          if (OWN_FOLDERS.has(basename(directory))) {
            break;
          }

          directory = dirname(directory);
        }
      },
    },
  ];
};

/** The guard extension sync wrote, and the events extension beside it where the agent has one. */
const planGuardsRemoval = (opts: { root: string; entry: TAgentEntry }): ISyncAction[] => {
  if (opts.entry.guards === null) {
    return [];
  }

  if (
    opts.entry.guards.kind === AgentGuardKinds.HOOKS_JSON ||
    opts.entry.guards.kind === AgentGuardKinds.CODEX_HOOKS
  ) {
    return planGuardHookRemoval({
      root: opts.root,
      path: join(opts.root, opts.entry.guards.path),
      relative: opts.entry.guards.path,
      kind: opts.entry.guards.kind,
    });
  }

  const events = AgentTable.eventsExtensionOf({ entry: opts.entry });

  return [
    ...planExtensionFileRemoval({ root: opts.root, relative: opts.entry.guards.path }),
    ...(events === undefined
      ? []
      : planExtensionFileRemoval({ root: opts.root, relative: events })),
  ];
};

const planMcpRemoval = (opts: { root: string; entry: TAgentEntry }): ISyncAction[] => {
  if (opts.entry.mcp.scope !== AgentScopes.PROJECT) {
    return [];
  }

  const path = join(opts.root, opts.entry.mcp.path);

  if (!existsSync(path)) {
    return [];
  }

  const text = readFileSync(path, 'utf8');
  const folder = dirname(opts.entry.mcp.path);
  const parent = OWN_FOLDERS.has(folder) ? join(opts.root, folder) : undefined;

  if (opts.entry.mcp.renderer === AgentRenderers.CODEX_TOML) {
    const removed = McpConfig.removeCodexBlock({ text });

    if (!removed.changed) {
      return [];
    }

    return removed.text === undefined
      ? [removeFile({ path, parent })]
      : [
          {
            path,
            status: SyncStatuses.REPLACED,
            note: 'the atlas block taken out',
            apply: () => {
              return writeFileSync(path, removed.text ?? '');
            },
          },
        ];
  }

  const key = opts.entry.mcp.renderer === AgentRenderers.SERVERS ? 'servers' : 'mcpServers';
  const removed = McpConfig.removeEntry({ text, key });

  if (!removed.ok) {
    return [
      { path, status: SyncStatuses.SKIPPED, note: removed.reason, apply: SyncActions.noChange },
    ];
  }

  if (removed.outcome === RemoveOutcomes.ABSENT) {
    return [];
  }

  return removed.text === undefined
    ? [removeFile({ path, parent })]
    : [
        {
          path,
          status: SyncStatuses.REPLACED,
          note: 'the atlas entry taken out',
          apply: () => {
            return writeFileSync(path, removed.text ?? '');
          },
        },
      ];
};

const planSkillLinkRemoval = (opts: { root: string; directory: string }): ISyncAction[] => {
  const target = join(opts.root, opts.directory);

  if (!existsSync(target) || SyncLinks.isSymlink({ path: target })) {
    return [];
  }

  const links = readdirSync(target)
    .map((name) => {
      return join(target, name);
    })
    .filter((path) => {
      return isSkillLink({ root: opts.root, path });
    });

  return links.map((path, index) => {
    return {
      path,
      status: SyncStatuses.REMOVED,
      apply: () => {
        rmSync(path, { force: true });

        if (index === links.length - 1) {
          removeIfEmpty({ path: target });
          removeIfEmpty({
            path: dirname(target) === join(opts.root, '.agents') ? '' : dirname(target),
          });
        }
      },
    };
  });
};

const planClaudeRemoval = (opts: { root: string }): ISyncAction[] => {
  const actions: ISyncAction[] = [];
  const shim = join(opts.root, SyncConstants.CLAUDE_TOOL_FILE);

  if (existsSync(shim) && readFileSync(shim, 'utf8').trim() === SyncConstants.CLAUDE_IMPORT_LINE) {
    actions.push(removeFile({ path: shim }));
  }

  const directory = join(opts.root, SyncConstants.CLAUDE_DIRECTORY);
  const settingsPath = join(directory, SyncConstants.SETTINGS_FILE);
  const managedPath = join(directory, SyncConstants.MANAGED_FILE);
  const settings = ProjectFileReader.jsonObject({ file: settingsPath });
  const managed = ProjectFileReader.jsonObject({ file: managedPath });

  if (settings !== undefined && managed !== undefined) {
    const remaining = ProjectSettings.removeManaged({ settings, managed });

    actions.push(
      Object.keys(remaining).length === 0
        ? removeFile({ path: settingsPath, note: 'only what sync wrote was in it' })
        : {
            path: settingsPath,
            status: SyncStatuses.REPLACED,
            note: 'the settings sync wrote taken out, yours kept',
            apply: () => {
              return writeFileSync(settingsPath, `${JSON.stringify(remaining, null, 2)}\n`);
            },
          },
    );
  }

  if (existsSync(managedPath)) {
    actions.push(removeFile({ path: managedPath }));
  }

  actions.push(
    ...planSkillLinkRemoval({ root: opts.root, directory: SyncConstants.CLAUDE_SKILLS }),
  );

  return actions;
};

export class AgentRemoval {
  /**
   * What sync created for the agents that are no longer chosen, taken back: the Claude shim and managed
   * settings, a file sync wrote whole, the atlas key it merged into a file that holds more, the Codex
   * block, and the skill links no remaining agent still reads. A file the user changed so the entry is
   * no longer sync's is left and reported.
   */
  static plan(opts: { root: string; removed: string[]; remaining: string[] }): ISyncAction[] {
    const table = AgentTable.read();
    const kept = new Set(
      table
        .filter((entry) => {
          return opts.remaining.includes(entry.id);
        })
        .map((entry) => {
          return entry.skills.dir;
        }),
    );
    const cleaned = new Set<string>();
    const actions: ISyncAction[] = [];
    const stillReadsShared = table.some((entry) => {
      return opts.remaining.includes(entry.id) && entry.mcp.scope === AgentScopes.SHARED;
    });
    let sharedDone = false;

    const removedEntries = table.filter((item) => {
      return opts.removed.includes(item.id);
    });

    for (const entry of removedEntries) {
      if (entry.id === AgentConstants.DEFAULT_AGENT) {
        actions.push(...planClaudeRemoval({ root: opts.root }));
      }

      actions.push(...planMcpRemoval({ root: opts.root, entry }));
      actions.push(...planGuardsRemoval({ root: opts.root, entry }));

      if (entry.mcp.scope === AgentScopes.SHARED && !stillReadsShared && !sharedDone) {
        sharedDone = true;
        actions.push(...planSharedMcpRemoval({ root: opts.root }));
      }

      if (
        entry.skills.dir !== SyncConstants.CLAUDE_SKILLS &&
        !kept.has(entry.skills.dir) &&
        !cleaned.has(entry.skills.dir)
      ) {
        cleaned.add(entry.skills.dir);
        actions.push(...planSkillLinkRemoval({ root: opts.root, directory: entry.skills.dir }));
      }
    }

    return actions;
  }
}
