import { join, relative } from 'node:path';
import { ProjectFileReader, ProjectLayout, RecordValue } from '../common/index.ts';
import { AgentConstants, AgentGuardKinds } from '../agents/common/index.ts';
import {
  AgentSelection,
  AgentTable,
  GuardHook,
  HooksFolder,
  HooksGuardStates,
  LocalChoice,
} from '../agents/index.ts';
import { CommitHook, CommitHookStates, GitHooks } from '../commit/index.ts';
import type { TGitHook } from '../commit/index.ts';
import {
  AgentFiles,
  AgentsBlockPlan,
  LegacyGuards,
  SyncPlanner,
  SyncStatuses,
} from '../sync/index.ts';
import { ProjectGuards } from '../hooks/index.ts';
import { AtlasStatus } from '@venizia/vulcan-atlas';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Makefile } from './makefile.ts';
import { Violations } from './violations.ts';

/** `bun run x`, `npm run -s x`, `pnpm run x`, `yarn x` and `yarn run x`: the name of the script a script calls; flags before the name are skipped. */
const PACKAGE_SCRIPT_CALL =
  /\b(?:bun|npm|pnpm)\s+run\s+(?:-\S+\s+)*([\w:.-]+)|\byarn\s+(?:run\s+)?([\w:.-]+)/g;

/** The checks of what a clone gets from sync and install: the agent files, the commit hook, the install script and the atlas sources. */
export class CloneChecks {
  static checkAdapters(opts: ICheckContext): IViolation[] {
    const pending = SyncPlanner.plan({
      root: opts.root,
      config: opts.config,
      agents: AgentSelection.resolveQuietly({ root: opts.root, configAgents: opts.config.agents }),
    })
      .filter((action) => {
        return action.status !== SyncStatuses.UNCHANGED;
      })
      .filter((action) => {
        return !SyncPlanner.manifestPaths({ root: opts.root }).includes(action.path);
      });
    const absent = pending.filter((action) => {
      return action.status === SyncStatuses.CREATED;
    });
    const differing = pending.filter((action) => {
      return action.status !== SyncStatuses.CREATED;
    });

    // A clean checkout has none of the gitignored adapters: say so once, with the fix, not once per file.
    const violations =
      absent.length === 0
        ? []
        : [
            Violations.createViolation({
              check: DoctorChecks.ADAPTERS,
              file: relative(opts.root, absent[0].path),
              message: `not synced yet - run '${ProjectLayout.VULCAN_COMMAND} project sync' (make vulcan-sync) first`,
            }),
          ];

    return [
      ...violations,
      ...differing.map((action) => {
        return Violations.createViolation({
          check: DoctorChecks.ADAPTERS,
          file: relative(opts.root, action.path),
          message:
            action.status === SyncStatuses.SKIPPED
              ? (action.note ?? 'skipped by sync')
              : `stale (${action.status}) - run '${ProjectLayout.VULCAN_COMMAND} project sync'`,
        });
      }),
    ];
  }

  /**
   * The Antigravity hooks file, when Antigravity is in use and holds our entry: an entry agy cannot read makes it ignore the whole file, ours with it
   * and without a word. Only what was seen in a real run is checked (`GuardHook.problems`).
   */
  static checkAgentHooks(opts: ICheckContext): IViolation[] {
    const antigravity = AgentTable.read().find((entry) => {
      return entry.guards?.kind === AgentGuardKinds.HOOKS_JSON;
    });
    const agents = AgentSelection.resolveQuietly({
      root: opts.root,
      configAgents: opts.config.agents,
    });

    if (antigravity?.guards == null || !agents.includes(antigravity.id)) {
      return [];
    }

    const file = antigravity.guards.path;
    const text = ProjectFileReader.text({ file: join(opts.root, file) });

    return GuardHook.problems({ text }).map((message) => {
      return Violations.createViolation({
        check: DoctorChecks.AGENT_HOOKS,
        file,
        message: `Antigravity ignores this whole file, so the VULCAN guards do not run: ${message}`,
      });
    });
  }

  /**
   * `guard.antigravity.runWorkflow` is on and Antigravity is in use: `run_workflow` runs Python the guards cannot read, so with the switch on every guard of
   * the project is advisory for it (V-W00-001). A warning that says so, never a violation: the owner chose it.
   */
  static checkRunWorkflow(opts: ICheckContext): IViolation[] {
    const antigravity = AgentTable.read().find((entry) => {
      return entry.guards?.kind === AgentGuardKinds.HOOKS_JSON;
    });
    const agents = AgentSelection.resolveQuietly({
      root: opts.root,
      configAgents: opts.config.agents,
    });

    // The guard obeys the manifest `sync` wrote, so a manifest still on after the config was turned off is caught too.
    const inConfig = opts.config.guard.antigravity.runWorkflow.use;
    const inManifest = ProjectGuards.readPolicy({ root: opts.root, env: {} }).runWorkflow;

    if (
      (!inConfig && !inManifest) ||
      antigravity === undefined ||
      !agents.includes(antigravity.id)
    ) {
      return [];
    }

    return [
      Violations.createViolation({
        check: DoctorChecks.RUN_WORKFLOW,
        file: '.configs/vulcan.config.mts',
        message: `guard.antigravity.runWorkflow is on${inConfig === inManifest ? '' : inManifest ? ' in the manifest, which the guards obey, and off in the config: run vulcan project sync' : ' in the config and not yet in the manifest: run vulcan project sync'}: run_workflow is unguarded, its Python can change any file, the guard policy included`,
      }),
    ];
  }

  /**
   * With `agent.hooksFolder`: the package the guards run from has no `base/hooks/guard.ts` (an older release). `sync` then writes the three guard entries of the earlier release, which
   * work with that package, so the finding says so; when the settings hold the `guard.ts` entry instead (an earlier sync, or by hand) it cannot run, and every call bar a repair line is denied.
   * A warning, never a violation. A pin that is not installed says nothing here: that is an install to run.
   */
  static checkGuardsPin(opts: ICheckContext): IViolation[] {
    const { hooksFolder } = opts.config;
    const pin = HooksFolder.hasGuard({ root: opts.root, hooksFolder });
    const settings = ProjectFileReader.jsonObject({
      file: join(opts.root, '.claude', 'settings.json'),
    });
    const holdsGuardEntry = settings !== undefined && LegacyGuards.hasGuardEntry({ settings });

    if (hooksFolder === undefined || pin === HooksGuardStates.YES) {
      return [];
    }

    if (pin === HooksGuardStates.ABSENT && !holdsGuardEntry) {
      return [];
    }

    const sync = `${ProjectLayout.VULCAN_COMMAND} project sync`;
    const message = holdsGuardEntry
      ? `${hooksFolder} has no base/hooks/guard.ts, but .claude/settings.json holds the entry that runs it: it cannot run, and every call bar a repair line is denied. Run \`${sync}\` to write the guard entries of the earlier release, or pin a release that has guard.ts`
      : `${hooksFolder} has no base/hooks/guard.ts: the guard entries of the earlier release are the ones in use. Pin a release that has it, then run \`${sync}\``;

    return [
      Violations.createViolation({
        check: DoctorChecks.GUARDS_PIN,
        file: join(hooksFolder, 'node_modules', '@venizia', 'vulcan', 'package.json'),
        message,
      }),
    ];
  }

  /** The developer's stored agents must parse and name known agents; a broken file would otherwise hide as a default. */
  static checkAgents(opts: ICheckContext): IViolation[] {
    const stored = LocalChoice.read({ root: opts.root });

    return stored.ok
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.AGENTS,
            file: AgentConstants.LOCAL_FILE,
            message: stored.error,
          }),
        ];
  }

  /**
   * The git hook `hook` in this clone (`commit-msg` when the project turned a commit check on, `post-commit` when it turned on
   * `board.events.postCommit`): a missing or out-of-date one is fixed by `vulcan project sync`; one that is not ours and does not call
   * vulcan, or one a project with `core.hooksPath` owns, is told the line to add. Per clone, so a warning and never a violation.
   */
  static checkCommitHook(opts: ICheckContext & { hook?: TGitHook }): IViolation[] {
    const hook = opts.hook ?? GitHooks.COMMIT_MSG;
    const status = CommitHook.stateOf({ root: opts.root, config: opts.config, hook });
    const file = relative(opts.root, status.path);
    const fix = `run '${ProjectLayout.VULCAN_COMMAND} project sync' (make vulcan-sync)`;
    const effect =
      hook === GitHooks.POST_COMMIT
        ? 'your own commits are not logged'
        : 'commit messages are not checked';
    const feature = hook === GitHooks.POST_COMMIT ? 'commit log' : 'commit check';

    const say = (message: string): IViolation[] => {
      return [Violations.createViolation({ check: DoctorChecks.COMMIT_HOOK, file, message })];
    };

    switch (status.state) {
      case CommitHookStates.MISSING: {
        return say(`the ${hook} hook is not installed, so ${effect} - ${fix}`);
      }

      case CommitHookStates.STALE: {
        return say(`the ${hook} hook is out of date - ${fix}`);
      }

      case CommitHookStates.LEGACY: {
        return say(`the ${hook} hook is out of date: ${status.note ?? fix}`);
      }

      case CommitHookStates.UNWIRED: {
        return say(`the ${hook} hook does not run the ${feature} - ${status.note ?? fix}`);
      }

      case CommitHookStates.OTHER_PROJECT: {
        return say(`this project's ${feature} is not installed: ${status.note ?? fix}`);
      }

      default: {
        return [];
      }
    }
  }

  /**
   * An atlas source the last server run could not build, could not refresh (an older index is served), or has been building
   * for over ten minutes in a server that is still running: the agents of this project read the `.d.ts` files by hand
   * until it is served. A warning with what `vulcan atlas status` prints; a build left by a closed session is not one.
   */
  static checkAtlasSources(opts: ICheckContext): IViolation[] {
    const problems = AtlasStatus.problemsOf({ root: opts.root }).filter((problem) => {
      return problem.type !== 'abandoned';
    });

    return problems.length === 0
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.ATLAS_SOURCE,
            file: AtlasStatus.recordFileOf({ root: opts.root }),
            message: `an atlas source is not served as it should be: ${problems
              .map((problem) => {
                return `${problem.source}: ${problem.type} (${problem.detail})`;
              })
              .join(' | ')} - run \`${ProjectLayout.VULCAN_COMMAND} atlas status\` for the record`,
          }),
        ];
  }

  /**
   * The root `package.json` runs `vulcan project sync` in no install script (`prepare` or `postinstall`, directly or as `make vulcan-sync`):
   * a clone that has not run it has no manifest and no hooks, and `bun install` is where one is expected to get them. A note,
   * for a project that has a root `package.json`.
   */
  static checkPrepareScript(opts: ICheckContext): IViolation[] {
    const manifest = ProjectFileReader.jsonObject({ file: join(opts.root, 'package.json') });

    if (manifest === undefined) {
      return [];
    }

    const scripts: unknown = manifest['scripts'];

    const scriptOf = (name: string): string | undefined => {
      const script = RecordValue.isRecord(scripts) ? scripts[name] : undefined;

      return typeof script === 'string' ? script : undefined;
    };

    const names = ['prepare', 'postinstall'];

    // A script that runs `make <target>` runs what the Makefile says for it: its recipes, and the targets they call, are read, never run.
    const isViaMake = (script: string | undefined): boolean => {
      return (
        script !== undefined &&
        Makefile.reaches({
          root: opts.root,
          targets: Makefile.parseMakeCalls({ text: script }),
          needle: /(?:\bvulcan|\$[({]\w+[)}])\s+project\s+sync\b/,
        })
      );
    };

    // A script that runs another script of the same package.json (`bun run setup`) runs what that one says; followed, never run.
    const isCurrent = (current: { script: string | undefined; seen?: Set<string> }): boolean => {
      const { script, seen = new Set<string>() } = current;

      if (script === undefined) {
        return false;
      }

      if (
        ['vulcan project sync', 'vulcan-sync'].some((text) => {
          return script.includes(text);
        }) ||
        /vulcan\s+project\s+sync\b/.test(script) ||
        isViaMake(script)
      ) {
        return true;
      }

      const scriptMatches = script.matchAll(PACKAGE_SCRIPT_CALL);

      for (const call of scriptMatches) {
        const name = call[1] ?? call[2];

        if (name !== undefined && !seen.has(name)) {
          seen.add(name);

          if (isCurrent({ script: scriptOf(name), seen })) {
            return true;
          }
        }
      }

      return false;
    };

    // The old name still runs in this release, but the script of a project is the form doctor prints now.
    const isOld = (script: string | undefined): boolean => {
      return script !== undefined && /vulcan\s+sync\b/.test(script);
    };

    const fix = `set "prepare": "${ProjectLayout.PREPARE_SCRIPT.replaceAll('"', '\\"')}" in scripts`;

    if (
      names.some((name) => {
        return isCurrent({ script: scriptOf(name) });
      })
    ) {
      return [];
    }

    const makeCalls = names.flatMap((name) => {
      return Makefile.parseMakeCalls({ text: scriptOf(name) ?? '' });
    });

    return [
      Violations.createViolation({
        check: DoctorChecks.PREPARE,
        file: 'package.json',
        message: names.some((name) => {
          return isOld(scriptOf(name));
        })
          ? `the install script still uses the old \`sync\` name (no \`project\` before it), which still works in this release and goes in the next: ${fix}`
          : makeCalls.length > 0
            ? `the install script runs make ${makeCalls.join(' ')}, and no recipe it reaches runs vulcan project sync: a fresh clone has no hooks until someone runs it; add \`${ProjectLayout.VULCAN_COMMAND} project sync\` to one of those recipes and keep the rest of the script`
            : `no install script runs vulcan project sync: a fresh clone has no hooks until someone runs it; ${fix}`,
      }),
    ];
  }

  /** Git tracks `.claude/settings.json`: it is generated by sync in every clone, so a committed copy goes stale and drifts. A warning with the git command. */
  static checkClaudeSettingsTracked(opts: ICheckContext): IViolation[] {
    return AgentFiles.isTracked({ root: opts.root, path: ProjectLayout.CLAUDE_SETTINGS_FILE })
      ? [
          Violations.createViolation({
            check: DoctorChecks.CLAUDE_SETTINGS,
            file: ProjectLayout.CLAUDE_SETTINGS_FILE,
            message: `git tracks this file, which \`vulcan project sync\` writes in every clone: run git rm --cached ${ProjectLayout.CLAUDE_SETTINGS_FILE} (sync keeps it out of git from then on)`,
          }),
        ]
      : [];
  }

  /** Info only: the Atlas, rules or skills block of AGENTS.md is missing or out of date. */
  static checkAtlasBlock(opts: ICheckContext): IViolation[] {
    const merged = AgentsBlockPlan.merged({ root: opts.root, config: opts.config });

    return merged === undefined || !merged.changed
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.AGENTS,
            file: 'AGENTS.md',
            message: `the Atlas, rules or skills block of AGENTS.md is missing or out of date - run '${ProjectLayout.VULCAN_COMMAND} project sync'`,
          }),
        ];
  }
}
