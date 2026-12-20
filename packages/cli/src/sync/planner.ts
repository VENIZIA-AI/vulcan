import { StderrLogger } from '@venizia/vulcan-okf';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { GuardWrapper } from '../agents/guard-wrapper.ts';
import { AgentTable, HooksFolder, HooksGuardStates } from '../agents/index.ts';
import { AgentSignaturePolicies } from '../commit/common/index.ts';
import { BASE_DIRECTORY, BaseDirectory, TextValue } from '../common/index.ts';
import { CodingAgents } from '../config/index.ts';
import type { TVulcanConfigOutput } from '../config/index.ts';
import { ManifestConstants, ProjectManifest } from '../manifest/index.ts';
import { RuleSlots, RuleStore } from '../rules/index.ts';
import { AgentFiles } from './agent-files.ts';
import { SyncActions, SyncConstants, SyncLinks, SyncStatuses } from './common/index.ts';
import type { ISyncAction, TSettings } from './common/index.ts';
import { LegacyGuards } from './legacy-guards.ts';
import { isSettingsObject, ProjectSettings } from './settings.ts';

/** `CLAUDE.md` holds only `@AGENTS.md`: sync writes it when absent and leaves any other file alone. */
const planClaudeImport = (opts: { root: string }): ISyncAction => {
  const path = join(opts.root, SyncConstants.CLAUDE_TOOL_FILE);

  const write = (): void => {
    return writeFileSync(path, `${SyncConstants.CLAUDE_IMPORT_LINE}\n`);
  };

  if (!existsSync(path)) {
    return { path, status: SyncStatuses.CREATED, apply: write };
  }

  const content = readFileSync(path, 'utf8');

  if (content.trim() === SyncConstants.CLAUDE_IMPORT_LINE) {
    return { path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange };
  }

  return {
    path,
    status: SyncStatuses.SKIPPED,
    note: `hand-written - delete it to let sync write '${SyncConstants.CLAUDE_IMPORT_LINE}'`,
    apply: SyncActions.noChange,
  };
};

const readSettingsFile = (opts: { path: string }): TSettings | undefined => {
  if (!existsSync(opts.path)) {
    return {};
  }

  try {
    const parsed = { value: JSON.parse(readFileSync(opts.path, 'utf8')) };

    return isSettingsObject(parsed) ? parsed.value : undefined;
  } catch (error) {
    StderrLogger.note(`[readSettingsFile] ${opts.path} | ${TextValue.messageOf({ error })}`);

    return undefined;
  }
};

/** Shipped settings, the chosen slot options, the empty attribution of a project that denies agent signatures, the event log hooks, the project's hooks and `claude.settings` - what sync owns. */
const buildManagedOverlay = (opts: {
  config: TVulcanConfigOutput;
  /** The pin has no `guard.ts`, or is not installed: the overlay holds the three old entries, written as release 0.5.0-18 wrote them, in place of the one new entry (see `LegacyGuards`). */
  isOldWiring: boolean;
}): TSettings => {
  const hooks = (text: string): TSettings => {
    return JSON.parse(HooksFolder.rewrite({ text, hooksFolder: opts.config.hooksFolder }));
  };

  let overlay: TSettings = hooks(
    readFileSync(join(BASE_DIRECTORY, 'claude', SyncConstants.SETTINGS_FILE), 'utf8'),
  );

  overlay = GuardWrapper.swapCommand({ settings: overlay, hooksFolder: opts.config.hooksFolder });

  if (opts.isOldWiring) {
    overlay = ProjectSettings.merge({
      base: LegacyGuards.withoutGuard({ overlay }),
      overlay: LegacyGuards.wiring({ hooksFolder: opts.config.hooksFolder }),
    });
  }

  const slotEntries = Object.entries(RuleSlots.read());

  const chosen = RuleStore.canonicalChoices({ chosen: opts.config.rules });

  for (const [id, slot] of slotEntries) {
    const choice = chosen[id];
    const settings = choice === undefined ? undefined : slot.options[choice]?.settings;

    if (settings !== undefined) {
      overlay = ProjectSettings.merge({ base: overlay, overlay: settings });
    }
  }

  if (opts.config.commit.message.agent.signature === AgentSignaturePolicies.DENY) {
    overlay = ProjectSettings.merge({
      base: overlay,
      overlay: JSON.parse(
        readFileSync(join(BASE_DIRECTORY, 'claude', SyncConstants.COMMIT_ATTRIBUTION_FILE), 'utf8'),
      ),
    });
  }

  if (opts.config.events.hooks.use) {
    overlay = ProjectSettings.merge({
      base: overlay,
      overlay: hooks(
        readFileSync(join(BASE_DIRECTORY, 'claude', SyncConstants.EVENTS_FILE), 'utf8'),
      ),
    });
  }

  return ProjectSettings.merge({ base: overlay, overlay: opts.config.claude.settings });
};

/** The previous overlay is taken back before the new one merges in, so removed choices really disappear. */
const planSettings = (opts: { root: string; config: TVulcanConfigOutput }): ISyncAction => {
  const directory = join(opts.root, SyncConstants.CLAUDE_DIRECTORY);
  const path = join(directory, SyncConstants.SETTINGS_FILE);
  const managedPath = join(directory, SyncConstants.MANAGED_FILE);
  const current = readSettingsFile({ path });

  if (current === undefined) {
    return {
      path,
      status: SyncStatuses.SKIPPED,
      note: 'not valid JSON (or not an object) - left untouched; fix it, then re-run sync',
      apply: SyncActions.noChange,
    };
  }

  const previous = readSettingsFile({ path: managedPath }) ?? {};
  // The wiring depends on the pin alone: with `agent.hooksFolder` and a pin that has no `guard.ts` (or none installed) the three old entries are written, which fail closed
  // until `bun install` and work with the 0.5.0-18 package; a pin that has it, or no hooks folder, gets the one new entry.
  const isOldWiring =
    opts.config.hooksFolder !== undefined &&
    HooksFolder.hasGuard({ root: opts.root, hooksFolder: opts.config.hooksFolder }) !==
      HooksGuardStates.YES;
  const overlay = buildManagedOverlay({ config: opts.config, isOldWiring });
  const base = LegacyGuards.strip({
    settings: ProjectSettings.removeManaged({ settings: current, managed: previous }),
  });
  const merged = ProjectSettings.merge({ base, overlay });

  const wanted = ProjectSettings.keepKeyOrder({ settings: merged, reference: current });

  const text = `${JSON.stringify(wanted, null, 2)}\n`;
  const managedText = `${JSON.stringify(overlay, null, 2)}\n`;
  const before = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  const managedBefore = existsSync(managedPath) ? readFileSync(managedPath, 'utf8') : undefined;

  if (before === text && managedBefore === managedText) {
    return { path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange };
  }

  return {
    path,
    status: before === undefined ? SyncStatuses.CREATED : SyncStatuses.REPLACED,
    note: 'shipped, slot and agent.claude.settings over personal keys',
    apply: () => {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path, text);
      writeFileSync(managedPath, managedText);
    },
  };
};

/**
 * Shipped skills, and for Claude the project's too, linked flat into `directory/<name>`; a real
 * directory there is left alone. The project's own skills already live in `.agents/skills`, so that
 * folder gets the shipped links only.
 */
const planSkillLinks = (opts: {
  root: string;
  /** The agent's skills folder from the table, relative to the project. */
  directory: string;
  withProject: boolean;
}): ISyncAction[] => {
  const target = join(opts.root, opts.directory);

  // A symlinked skills directory points outside the project: writing links through it would land them there.
  if (SyncLinks.isSymlink({ path: target })) {
    return [
      {
        path: target,
        status: SyncStatuses.SKIPPED,
        note: 'a symlink - left untouched',
        apply: SyncActions.noChange,
      },
    ];
  }

  const stableSkills = join(BaseDirectory.stableOf(opts), SyncConstants.SKILLS_DIRECTORY);
  const shipped = SyncLinks.skillDirectoriesIn({
    directory: join(BASE_DIRECTORY, SyncConstants.SKILLS_DIRECTORY),
  }).map((source) => {
    return join(stableSkills, basename(source));
  });
  const shippedNames = new Set(
    shipped.map((source) => {
      return basename(source);
    }),
  );
  const project = opts.withProject
    ? SyncLinks.skillDirectoriesIn({
        directory: join(opts.root, '.agents', SyncConstants.SKILLS_DIRECTORY),
      })
    : [];

  // Extend only: a project skill never takes a shipped skill's link; doctor reports the clash.
  const shadowing: ISyncAction[] = project
    .filter((source) => {
      return shippedNames.has(basename(source));
    })
    .map((source) => {
      return {
        path: source,
        status: SyncStatuses.SKIPPED,
        note: "shadows a shipped skill - rename it ('vulcan project doctor' reports it)",
        apply: SyncActions.noChange,
      };
    });
  const sources = [
    ...shipped,
    ...project.filter((source) => {
      return !shippedNames.has(basename(source));
    }),
  ];

  const links = sources.map((source): ISyncAction => {
    const path = join(target, basename(source));

    const link = (): void => {
      mkdirSync(target, { recursive: true });
      symlinkSync(resolve(source), path);
    };

    if (SyncLinks.isSymlink({ path })) {
      return readlinkSync(path) === resolve(source)
        ? { path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }
        : {
            path,
            status: SyncStatuses.REPLACED,
            apply: () => {
              rmSync(path);
              link();
            },
          };
    }

    return existsSync(path)
      ? {
          path,
          status: SyncStatuses.SKIPPED,
          note: 'a real directory - left untouched',
          apply: SyncActions.noChange,
        }
      : { path, status: SyncStatuses.CREATED, apply: link };
  });

  // A link into the shipped skills whose skill this VULCAN no longer has (a downgrade, a retired
  // skill) is sync's own and dead: taken back. Any other link or directory stays.
  // A link into the project's own skills whose folder the user removed is dead the same way.
  const projectRoot = join(opts.root, '.agents', SyncConstants.SKILLS_DIRECTORY);
  const linked = new Set(
    sources.map((source) => {
      return basename(source);
    }),
  );
  const stale = (existsSync(target) ? readdirSync(target) : [])
    .filter((name) => {
      return !linked.has(name);
    })
    .map((name) => {
      return join(target, name);
    })
    .filter((path) => {
      return SyncLinks.isSymlink({ path }) && !existsSync(path);
    })
    .map((path) => {
      return { path, destination: readlinkSync(path) };
    })
    .filter(({ destination }) => {
      return (
        SyncLinks.isShippedSkillTarget({ root: opts.root, destination }) ||
        (opts.withProject && destination.startsWith(`${projectRoot}/`))
      );
    })
    .map(({ path, destination }): ISyncAction => {
      return {
        path,
        status: SyncStatuses.REMOVED,
        note: destination.startsWith(`${projectRoot}/`)
          ? 'a skill that is gone'
          : 'a shipped skill this version no longer has',
        apply: () => {
          return rmSync(path);
        },
      };
    });

  return [...links, ...shadowing, ...stale];
};

/** The skills folders of the chosen agents, each once, in table order: agents that read one folder share its links. */
const skillDirectoriesOf = (opts: { agents: string[] }): string[] => {
  return [
    ...new Set(
      AgentTable.read()
        .filter((entry) => {
          return opts.agents.includes(entry.id);
        })
        .map((entry) => {
          return entry.skills.dir;
        }),
    ),
  ];
};

/** Plans the files `vulcan project sync` writes, as a list of actions, without touching disk; also used by `vulcan project doctor` to find drift. */
export class SyncPlanner {
  /** One generated file: created, replaced when it differs from `text`, or unchanged. */
  private static planFile(opts: { root: string; file: string; text: string }): ISyncAction {
    const path = join(opts.root, opts.file);

    const write = (): void => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, opts.text);
    };

    if (!existsSync(path)) {
      return { path, status: SyncStatuses.CREATED, apply: write };
    }

    return readFileSync(path, 'utf8') === opts.text
      ? { path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }
      : { path, status: SyncStatuses.REPLACED, apply: write };
  }

  /**
   * The manifests (Project Contract v1, C1), rendered from the config: the local manifest every hook reads, and in a
   * repository that publishes (`ProjectManifest.publishes`) the descriptor atlas reads (committed) and, until a later
   * release, a copy of it at the path of earlier releases, `.agents/vulcan.manifest.json` (committed too): atlas of
   * 0.5.0-6 and before finds a source's manifest only there. Elsewhere the two are not written, and one left untracked
   * from an earlier sync is removed; a tracked one is left as it is.
   */
  static planManifest(opts: {
    root: string;
    config: TVulcanConfigOutput;
    /** The modules of the config, when the caller scanned them already (`vulcan project sync` scans once). */
    configModules?: string[];
  }): ISyncAction[] {
    const local = SyncPlanner.planFile({
      root: opts.root,
      file: ManifestConstants.FILE,
      text: ProjectManifest.render(opts),
    });

    if (!ProjectManifest.publishes(opts)) {
      return [
        local,
        ...(AgentFiles.isRepository(opts)
          ? [ManifestConstants.DESCRIPTOR_FILE, ManifestConstants.LEGACY_FILE].flatMap((file) => {
              return SyncPlanner.planLeftover({ root: opts.root, file });
            })
          : SyncPlanner.planKept(opts)),
      ];
    }

    const descriptor = ProjectManifest.renderDescriptor(opts);

    return [
      local,
      SyncPlanner.planFile({
        root: opts.root,
        file: ManifestConstants.DESCRIPTOR_FILE,
        text: descriptor,
      }),
      SyncPlanner.planFile({
        root: opts.root,
        file: ManifestConstants.LEGACY_FILE,
        text: descriptor,
      }),
    ];
  }

  /** The descriptor and its copy in a folder that is not a repository: nothing is deleted without git, so one note says they are left. */
  private static planKept(opts: { root: string }): ISyncAction[] {
    const kept = [ManifestConstants.DESCRIPTOR_FILE, ManifestConstants.LEGACY_FILE].filter(
      (file) => {
        return existsSync(join(opts.root, file));
      },
    );

    return kept.length === 0
      ? []
      : [
          {
            path: join(opts.root, kept[0] ?? ManifestConstants.DESCRIPTOR_FILE),
            status: SyncStatuses.SKIPPED,
            note: `not a repository: ${kept.join(' and ')} ${kept.length === 1 ? 'is' : 'are'} left; delete ${kept.length === 1 ? 'it' : 'them'} by hand`,
            apply: SyncActions.noChange,
          },
        ];
  }

  /** A descriptor or its copy that a repository which does not publish carries from an earlier sync, untracked: removed. A tracked one is never touched. */
  private static planLeftover(opts: { root: string; file: string }): ISyncAction[] {
    const path = join(opts.root, opts.file);

    // Only what git says is untracked is removed: a state git cannot give is never a reason to delete.
    return !existsSync(path) ||
      AgentFiles.trackState({ root: opts.root, path: opts.file }) !== 'untracked'
      ? []
      : [
          {
            path,
            status: SyncStatuses.REMOVED,
            note: 'a repository that publishes no package has no descriptor',
            apply: () => {
              return rmSync(path);
            },
          },
        ];
  }

  /** The paths of the manifest actions, so a check of the adapters can leave them to the manifest check. */
  static manifestPaths(opts: { root: string }): string[] {
    return [
      ManifestConstants.FILE,
      ManifestConstants.DESCRIPTOR_FILE,
      ManifestConstants.LEGACY_FILE,
    ].map((file) => {
      return join(opts.root, file);
    });
  }

  /** Every adapter the project's agents need, and the manifest every project carries - planned, not written. */
  static plan(opts: {
    root: string;
    config: TVulcanConfigOutput;
    /** The agents this machine chose (`AgentSelection.resolve`); only Claude has adapters until the renderers land. */
    agents: string[];
    /** The modules of the config, when the caller scanned them already. */
    configModules?: string[];
  }): ISyncAction[] {
    return [
      ...(opts.agents.includes(CodingAgents.CLAUDE)
        ? [planClaudeImport({ root: opts.root }), planSettings(opts)]
        : []),
      ...skillDirectoriesOf({ agents: opts.agents }).flatMap((directory) => {
        return planSkillLinks({
          root: opts.root,
          directory,
          withProject: directory === SyncConstants.CLAUDE_SKILLS,
        });
      }),
      ...AgentFiles.plan({
        root: opts.root,
        agents: opts.agents,
        hooksFolder: opts.config.hooksFolder,
        hasEvents: opts.config.events.hooks.use,
      }),
      ...SyncPlanner.planManifest(opts),
    ];
  }
}
