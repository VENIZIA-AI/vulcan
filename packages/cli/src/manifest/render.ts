import { BunFormatter } from '@venizia/vulcan-okf';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ProviderTypes } from '../board/common/constants.ts';
import { AgentSignaturePolicies } from '../commit/common/index.ts';
import { EnvVariables } from '../common/index.ts';
import { ConfigImports } from '../config/imports.ts';
import { ProjectPackages } from '../config/index.ts';
import type { TVulcanConfigOutput } from '../config/index.ts';
import { EventLimitsConfig } from '../config/sections/events/limits.ts';
import { TransportCursor } from '../config/sections/events/transports.ts';
import { GuardDecisions } from '../hooks/common/index.ts';
import { ProjectRules, RuleStore } from '../rules/index.ts';
import { AgentFiles } from '../sync/agent-files.ts';
import { ThemeTokens } from '../theme/index.ts';
import { TransportHosts } from '../transports/hosts.ts';

export class ManifestConstants {
  /** Local, not committed: the whole manifest, which every hook, the board and the doctor read. Each clone writes its own with `vulcan project sync`. */
  static readonly FILE = '.agents/local/vulcan.manifest.json';
  /** Committed and generated: the part of the manifest that readers of a checkout need without running `vulcan project sync` (atlas, the wiki build). */
  static readonly DESCRIPTOR_FILE = '.agents/atlas.manifest.json';
  /**
   * The one file of earlier releases, kept as a DATA-ONLY copy of the descriptor (the same text) until a later
   * release: atlas of 0.5.0-6 and before reads a source's manifest only at this path, and resolves a source's ref through it
   * before it can pin a release tag. A newer atlas reads the descriptor first.
   */
  static readonly LEGACY_FILE = '.agents/vulcan.manifest.json';
  /** The keys of the descriptor: what `ProjectConfig` of atlas reads from a manifest, and the resolved theme the wiki build takes its colours from. */
  static readonly DESCRIPTOR_KEYS = [
    '$generated',
    'schemaVersion',
    'name',
    'packages',
    'layout',
    'presets',
    'knowledge',
    'release',
    'sources',
    'atlas',
    'theme',
  ];

  static readonly SCHEMA_VERSION = 1;
  static readonly ENV = EnvVariables.VULCAN_MANIFEST;
  /** The first key: a reader sees at once that the file is generated. Readers ignore it. */
  static readonly GENERATED_KEY = '$generated';
  static readonly GENERATED_NOTE =
    'by vulcan project sync from .configs/vulcan.config.* - do not edit';
}

const HASH_LENGTH = 8;

/**
 * The IDs a manifest names the two write rules by until 0.6.0: a project whose hooks are pinned to an earlier release reads only
 * these and ignores a command with an ID it does not know. The current hooks read both forms.
 */
const MANIFEST_RULE_IDS: Record<string, string> = {
  'V-W01-001': 'V-W-02',
  'V-W01-002': 'V-W-03',
};

/**
 * The manifest's `guard` block: what the project sets for the guards, as data a hook reads without the config, so a
 * config this VULCAN cannot parse never changes a guard: `outside` and `asks` (when not the default), `toolOwnedPaths`,
 * the commands of guard-writes, the push targets of guard-git, the runners the runner guard accepts, and the modules under
 * `.configs/` the config imports, which guard-outside protects like the config.
 */
const guardBlockOf = (opts: {
  config: TVulcanConfigOutput;
  configModules: string[];
}): { guard?: Record<string, unknown> } => {
  const { configModules } = opts;
  const { commands } = opts.config.guard.writes;
  const { askPush } = opts.config.guard.git;
  const { allow } = opts.config.guard.runners;
  const { outside, asks, toolOwnedPaths, antigravity } = opts.config.guard;
  const writes = {
    ...(commands.length === 0
      ? {}
      : {
          commands: commands.map((command) => {
            return {
              rule: MANIFEST_RULE_IDS[command.rule] ?? command.rule,
              what: command.what,
              pattern: command.pattern,
              ...(command.ignoreCase === true ? { ignoreCase: true } : {}),
            };
          }),
        }),
  };
  const block = {
    ...(outside === GuardDecisions.ASK ? {} : { outside }),
    ...(asks === GuardDecisions.ASK ? {} : { asks }),
    ...(toolOwnedPaths.length === 0 ? {} : { toolOwnedPaths }),
    ...(configModules.length === 0 ? {} : { configModules }),
    ...(Object.keys(writes).length === 0 ? {} : { writes }),
    ...(askPush.length === 0 ? {} : { git: { askPush } }),
    ...(allow.length === 0 ? {} : { runners: { allow } }),
    ...(antigravity.runWorkflow.use ? { antigravity: { runWorkflow: { use: true } } } : {}),
  };

  return Object.keys(block).length === 0 ? {} : { guard: block };
};

const commitBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { commit?: Record<string, unknown> } => {
  const { agent, subject } = opts.config.commit.message;
  const isDenied = agent.signature === AgentSignaturePolicies.DENY;

  if (!isDenied && subject === undefined) {
    return {};
  }

  return {
    commit: {
      message: {
        agent: {
          signature: agent.signature,
          ...(isDenied && agent.names.length > 0 ? { names: agent.names } : {}),
          ...(isDenied && agent.allow.length > 0 ? { allow: agent.allow } : {}),
        },
        ...(subject === undefined ? {} : { subject }),
      },
    },
  };
};

/** The manifest's `events` block, which the hooks and `vulcan event` read: only when the log is on or a limit is set. */
const eventsBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { events?: Record<string, unknown> } => {
  const { transports } = opts.config.events;
  const { log, ...limits } = EventLimitsConfig.settingsOf({ events: opts.config.events });
  // What a hook needs to bind a cursor and to check a profile entry's `sendTo`: name, type, use, the cursor's destination, the host and a digest of the entry; no secret.
  const listed = transports.map((entry) => {
    return {
      name: entry.name,
      type: entry.type,
      use: entry.use,
      destination: TransportCursor.of({ entry }),
      host: TransportHosts.of({ entry }),
      // Stands for the rest of the entry (limits, TLS), so that a halt ends when any of it changes.
      digest: createHash('sha256').update(JSON.stringify(entry)).digest('hex'),
      // The CA file, so that replacing it ends a halt too.
      ...('tls' in entry && entry.tls.ca !== undefined ? { ca: entry.tls.ca.file } : {}),
    };
  });
  const block = {
    ...limits,
    ...(listed.length === 0 ? {} : { transports: listed }),
  };

  return log || Object.keys(block).length > 0 ? { events: { log, ...block } } : {};
};

/** The manifest's `local` block, which the hooks and `vulcan project clean` read: when the automatic clean is off or the project names its tmp folder. */
const localBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { local?: Record<string, unknown> } => {
  const { autoClean, tmp } = opts.config.local;
  const block = {
    ...(autoClean ? {} : { autoClean: false }),
    ...(tmp === undefined ? {} : { tmp }),
  };

  return Object.keys(block).length === 0 ? {} : { local: block };
};

/**
 * The manifest's `theme` block: the accent seeds the project gave, its preset, and the resolved design tokens (both
 * modes, font, mono, radius) that the board, the pages and the wiki read. Always written: a project with no `theme`
 * gets the default preset. A theme the check refused never reaches here (the config does not load).
 */
const themeBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { theme?: Record<string, unknown> } => {
  const resolved = ThemeTokens.resolve({ theme: opts.config.theme });

  if (!resolved.ok) {
    return {};
  }

  const { preset, light, dark, font, mono, radius } = resolved.tokens;
  const { accent, accentDark, accentText } = opts.config.theme ?? {};

  return {
    theme: {
      ...(accent === undefined ? {} : { accent }),
      ...(accentDark === undefined ? {} : { accentDark }),
      ...(accentText === undefined ? {} : { accentText }),
      preset,
      tokens: { light, dark },
      font,
      mono,
      radius,
    },
  };
};

/** The manifest's `board` block, which `vulcan board show` reads: only what the project sets. */
const boardBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { board?: Record<string, unknown> } => {
  const { owner, title, logo, hostname, agents } = opts.config.board;

  return owner === undefined &&
    title === undefined &&
    hostname === undefined &&
    logo === undefined &&
    Object.keys(agents).length === 0
    ? {}
    : {
        board: {
          ...(owner === undefined ? {} : { owner }),
          ...(title === undefined ? {} : { title }),
          ...(logo === undefined ? {} : { logo }),
          ...(hostname === undefined ? {} : { hostname }),
          ...(Object.keys(agents).length === 0 ? {} : { agents }),
        },
      };
};

/** The manifest's `provider` block, which `vulcan board show` reads: written only when the code host is not GitHub. */
const providerBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { provider?: Record<string, unknown> } => {
  const { type, host } = opts.config.provider;

  return type === ProviderTypes.GITHUB
    ? {}
    : { provider: { type, ...(host === undefined ? {} : { host }) } };
};

/** The manifest's `atlas` block: only what the config sets (keys listed, the download turned off). */
const atlasBlockOf = (opts: {
  config: TVulcanConfigOutput;
}): { atlas?: Record<string, unknown> } => {
  const keys = opts.config.atlas.index?.keys ?? [];
  const block = {
    ...(keys.length === 0 ? {} : { index: { keys } }),
    ...(opts.config.atlas.prebuilt === false ? { prebuilt: false } : {}),
    ...(opts.config.atlas.limits?.download === undefined
      ? {}
      : { limits: { download: opts.config.atlas.limits.download } }),
  };

  return Object.keys(block).length === 0 ? {} : { atlas: block };
};

/** Renders `.agents/local/vulcan.manifest.json` from the config and the base rule hashes; written by `vulcan project sync`. */
export class ProjectManifest {
  /** `@acme/shop-workspace` gives `shop`; a project with no package name takes its directory's. */
  static projectNameOf(opts: { root: string; config: TVulcanConfigOutput }): string {
    if (opts.config.name !== undefined) {
      return opts.config.name;
    }

    const file = join(opts.root, 'package.json');
    const manifest: { name?: unknown } = existsSync(file)
      ? JSON.parse(readFileSync(file, 'utf8'))
      : {};
    const name = typeof manifest.name === 'string' ? manifest.name : basename(opts.root);

    return name
      .replace(/^@[^/]+\//, '')
      .replace(/-workspace$/, '')
      .toLowerCase();
  }

  /** Each base rule's ID with a hash of its text (`RuleStore.hashOf`): a sync after an upgrade can say which rules changed. */
  static buildBaseRuleHashes(opts: { packs?: string[] } = {}): Record<string, string> {
    return Object.fromEntries(
      Object.entries(RuleStore.read(opts)).map(([id, row]) => {
        return [id, RuleStore.hashOf({ row }).slice(0, HASH_LENGTH)];
      }),
    );
  }

  /**
   * The local manifest (Project Contract v1, C1): data only, rendered from the config with a fixed key order, so a stale
   * one shows as a diff. Not committed: every clone writes it with `vulcan project sync`.
   */
  static render(opts: {
    root: string;
    config: TVulcanConfigOutput;
    /** The modules of the config under `.configs/` (`ConfigImports.localModules`), when the caller scanned them already. */
    configModules?: string[];
  }): string {
    return BunFormatter.format({
      text: `${JSON.stringify(ProjectManifest.build(opts), null, 2)}\n`,
      file: ManifestConstants.FILE,
      root: opts.root,
    });
  }

  /**
   * Whether the repository publishes, so other projects read it as an atlas source: it signs the index it publishes
   * (`atlas.index.keys`), or git already tracks its descriptor (a source that signs nothing is read through that file).
   * Only such a repository writes the committed descriptor; an app keeps everything in the local manifest.
   */
  static publishes(opts: { root: string; config: TVulcanConfigOutput }): boolean {
    return (
      (opts.config.atlas.index?.keys.length ?? 0) > 0 ||
      // A folder with no repository has nothing to track: it publishes only by signing. A state git cannot give inside a
      // repository (a broken index) counts as tracked: a descriptor is never dropped on a guess.
      (AgentFiles.isRepository({ root: opts.root }) &&
        AgentFiles.trackState({ root: opts.root, path: ManifestConstants.DESCRIPTOR_FILE }) !==
          'untracked')
    );
  }

  /** The committed descriptor: the keys of the manifest that atlas reads, in the same order and with the same values. */
  static renderDescriptor(opts: { root: string; config: TVulcanConfigOutput }): string {
    // The descriptor holds no guard block, so the modules of the config are not read.
    const whole = ProjectManifest.build({ ...opts, configModules: [] });
    const descriptor = Object.fromEntries(
      Object.entries(whole).filter(([key]) => {
        return ManifestConstants.DESCRIPTOR_KEYS.includes(key);
      }),
    );

    return BunFormatter.format({
      text: `${JSON.stringify(descriptor, null, 2)}\n`,
      file: ManifestConstants.DESCRIPTOR_FILE,
      root: opts.root,
    });
  }

  private static build(opts: {
    root: string;
    config: TVulcanConfigOutput;
    /** The modules of the config under `.configs/` (`ConfigImports.localModules`), when the caller scanned them already. */
    configModules?: string[];
  }): Record<string, unknown> {
    const { config } = opts;
    const { wiki, changelogs, migrationFrom, datedUntil, siteUrl, codemodCommand } =
      config.knowledge;

    const manifest = {
      [ManifestConstants.GENERATED_KEY]: ManifestConstants.GENERATED_NOTE,
      schemaVersion: ManifestConstants.SCHEMA_VERSION,
      name: ProjectManifest.projectNameOf(opts),
      packages: ProjectPackages.resolve({ config }).map((entry) => {
        return {
          name: entry.name,
          dir: entry.dir,
          path: entry.path,
          aliases: entry.aliases,
          retired: entry.retired,
          ...(entry.type === undefined ? {} : { type: entry.type }),
          ...(entry.presetType === undefined ? {} : { presetType: entry.presetType }),
        };
      }),
      // Where each kind of app goes and the presets that make one: what an agent asked for a new app needs.
      ...(config.layout === undefined ? {} : { layout: config.layout }),
      ...(config.presets === undefined ? {} : { presets: config.presets }),
      knowledge: {
        bundle: config.knowledge.bundle,
        ...(wiki === undefined ? {} : { wiki }),
        ...(changelogs === undefined ? {} : { changelogs }),
        migrationFrom,
        ...(datedUntil === undefined ? {} : { datedUntil }),
        ...(siteUrl === undefined ? {} : { siteUrl }),
        ...(codemodCommand === undefined ? {} : { codemodCommand }),
      },
      release: {
        tagPattern: config.atlas.tagPattern,
        ...(config.atlas.legacyTagPatterns === undefined ||
        config.atlas.legacyTagPatterns.length === 0
          ? {}
          : { legacyTagPatterns: config.atlas.legacyTagPatterns }),
        ignoreTags: config.atlas.ignoreTags ?? [],
      },
      rules: {
        project: ProjectRules.pathOf({ root: opts.root }),
        base: ProjectManifest.buildBaseRuleHashes({ packs: config.packs }),
      },
      // The sources this project reads knowledge from (atlas, git mode); a project without any carries none.
      ...(config.atlas.sources.length === 0 ? {} : { sources: config.atlas.sources }),
      // The prebuilt index: the keys a published pair is checked with, and the switch; neither set, nothing is written.
      ...atlasBlockOf({ config }),
      // The commands and push targets the guards ask about beyond their own list; neither set, nothing is written.
      ...guardBlockOf({
        config,
        configModules: opts.configModules ?? ConfigImports.localModules({ root: opts.root }),
      }),
      // The design tokens: the preset, the seeds the project gave and the resolved set every consumer reads.
      ...themeBlockOf({ config }),
      ...commitBlockOf({ config }),
      // The names and the logo `vulcan board show` puts on its page; nothing set, nothing is written.
      ...boardBlockOf({ config }),
      // The code host the board reads; GitHub, the default, writes nothing.
      ...providerBlockOf({ config }),
      // The automatic clean of .agents/local is on unless the project turns it off here.
      ...localBlockOf({ config }),
      // Whether the Claude Code hooks write the agent event log, and the folder it goes to.
      ...eventsBlockOf({ config }),
      // The key a flow is named by; the hooks and `vulcan event` read it here, not from the config.
      ...(config.project === undefined ? {} : { project: { key: config.project.key } }),
    };

    return manifest;
  }
}
