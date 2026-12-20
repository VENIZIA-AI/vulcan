import { VulcanError } from '@venizia/vulcan-okf';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { CodemodRunner, NPM_NAME_PATTERN } from './codemod-runner.ts';
import { LibraryTypes, PackageTypes, SourcePins } from './constants.ts';
import { GitArgument } from './git-argument.ts';
import { AtlasLimits } from './limits.ts';
import { SiteURL } from './site-url.ts';
import type { TAppSide, TLibraryType, TPackageType, TSourcePin } from './types.ts';
import { WireValue } from './wire.ts';

/** The project's descriptor (Project Contract v1, C1): committed and generated, it holds what atlas reads, and nothing else. */
export const MANIFEST_FILE = '.agents/atlas.manifest.json';

/**
 * The one manifest file of VULCAN before 0.5.0, committed. A source pinned to an older ref still has only this one, so atlas
 * reads it when the descriptor is missing. Removed after one release.
 */
export const LEGACY_MANIFEST_FILE = '.agents/vulcan.manifest.json';

/** The manifest `vulcan project sync` writes in every clone, not committed: what atlas reads of its own project when the project publishes nothing and so has no descriptor. */
export const LOCAL_MANIFEST_FILE = '.agents/local/vulcan.manifest.json';

const MANIFEST_ENV = 'VULCAN_MANIFEST';

const ROOT_ENV = 'VULCAN_PROJECT_ROOT';

/** The manifest versions this atlas reads (V2); outside it, it says which VULCAN to upgrade to. */
const MANIFEST_SCHEMA_VERSION = 1;

const NPM_NAME_MAX_LENGTH = 214;

const DEFAULT_TAG_PATTERN = '<dir>-v<version>';

const DEFAULT_BUNDLE = '.agents/knowledge';

export interface IAtlasPackage {
  dir: string;
  name: string;
  /** From the root; `packages/<dir>` unless the manifest says otherwise. */
  path: string;
  aliases: string[];
  retired: boolean;
  /** `lib` for a library a preset made; absent for an app or a plain package. */
  type?: TPackageType;
  /** Which preset kind made a library; absent means `lib`. */
  presetType?: TLibraryType;
}

/** A preset an app of the project came from, as `vulcan package add --preset` takes it back. */
export interface IAtlasPreset {
  spec: string;
  side: TAppSide;
  summary: string;
  /** The summary of the preset's lib kind, when it makes libraries. */
  lib?: string;
  /** The summary of the preset's shared kind, when it makes side-neutral packages. */
  shared?: string;
}

export interface IAtlasProject {
  root: string;
  /** The source name every result carries (`<name>-atlas` names the server). */
  name: string;
  /** Release order; retired ones included, so their old changelogs and tags stay readable. */
  packages: IAtlasPackage[];
  /** The folders `vulcan package add` puts apps and packages in, each a folder or a list of folders; absent in an older manifest. */
  layout?: {
    backend?: string | string[];
    frontend?: string | string[];
    shared?: string | string[];
  };
  /** The presets this project's apps came from; absent when none was recorded. */
  presets?: IAtlasPreset[];
  /** `release.tagPattern`, the template of a release tag. */
  tagPattern: string;
  /** `release.legacyTagPatterns`: templates of an earlier tag layout, read after `tagPattern`; absent in an older manifest. */
  legacyTagPatterns?: string[];
  /** `release.ignoreTags`: globs of tags neither read nor checked. */
  ignoreTags: string[];
  /** Absolute: where the project's `typescript` resolves from. */
  typescriptFrom: string;
  /** Absolute paths. */
  knowledge: {
    bundle: string;
    wiki?: string;
    changelogs?: string;
    /** A date (dated files) or a version `X.Y.Z` (version folders from it on). */
    migrationFrom?: string;
    /** The last date a dated changelog file may carry. */
    datedUntil?: string;
    /** The address of the project's wiki, without a trailing slash: `migrate plan` builds the link to a step's upgrade guide on it. */
    siteUrl?: string;
    /** The runner of the migrations' codemods: a bare binary name, then fixed words; absent means `devz codemod`. */
    codemodCommand?: string[];
  };
  /** The sources this project reads knowledge from (git mode): `atlas.sources` of its config. */
  sources: { name: string; repo: string; ref: string; pin?: TSourcePin }[];
  /** The ed25519 public keys (base64, 32 raw bytes) whose signature a prebuilt index of this project must carry; absent when it publishes none. */
  indexKeys?: string[];
  /** `false` when the manifest turns the prebuilt-index download off for this project's sources; absent otherwise. */
  prebuilt?: false;
  /** `atlas.limits.download` of the manifest, in bytes; absent when it sets none or an unusable one. */
  downloadLimit?: number;
}

const isNpmName = (opts: { name: string }): boolean => {
  return opts.name.length <= NPM_NAME_MAX_LENGTH && NPM_NAME_PATTERN.test(opts.name);
};

/** A fetched manifest is data from elsewhere: a name that is not an npm name never reaches a path. */
const packagesOf = (opts: { value: unknown; label: string }): IAtlasPackage[] => {
  return (Array.isArray(opts.value) ? opts.value : []).flatMap((item) => {
    const entry = WireValue.recordOf({ value: item });
    const dir = WireValue.stringOf({ value: entry.dir });
    const aliases: unknown[] = Array.isArray(entry.aliases) ? entry.aliases : [];

    if (dir === undefined) {
      return [];
    }

    const name = WireValue.stringOf({ value: entry.name }) ?? dir;

    if (!isNpmName({ name })) {
      throw VulcanError.of({
        message: `atlas: ${opts.label} - package name '${name}' is not an npm package name`,
      });
    }

    return [
      {
        dir,
        name,
        path: WireValue.stringOf({ value: entry.path }) ?? `packages/${dir}`,
        aliases: aliases.filter((alias): alias is string => {
          return typeof alias === 'string';
        }),
        retired: entry.retired === true,
        ...(entry.type === PackageTypes.LIB || entry.type === PackageTypes.APP
          ? { type: entry.type }
          : {}),
        ...(entry.presetType === LibraryTypes.LIB || entry.presetType === LibraryTypes.SHARED
          ? { presetType: entry.presetType }
          : {}),
      },
    ];
  });
};

const layoutOf = (opts: { value: unknown }): Pick<IAtlasProject, 'layout'> => {
  const record = WireValue.recordOf({ value: opts.value });
  const layout = Object.fromEntries(
    ['backend', 'frontend', 'shared'].flatMap((key): [string, string | string[]][] => {
      const value = record[key];
      const folder = WireValue.stringOf({ value });
      const folders = Array.isArray(value)
        ? value.filter((entry): entry is string => {
            return typeof entry === 'string';
          })
        : [];

      if (folder !== undefined) {
        return [[key, folder]];
      }

      return folders.length === 0 ? [] : [[key, folders]];
    }),
  );

  return Object.keys(layout).length === 0 ? {} : { layout };
};

/** `atlas.limits.download` of the manifest: an integer within the bounds atlas keeps; nothing is added otherwise. */
const downloadLimitOf = (opts: { value: unknown }): Pick<IAtlasProject, 'downloadLimit'> => {
  const limits = WireValue.recordOf({ value: WireValue.recordOf({ value: opts.value }).limits });
  const downloadLimit = AtlasLimits.validDownloadOf({ value: limits.download });

  return downloadLimit === undefined ? {} : { downloadLimit };
};

/** `atlas.index.keys` of the manifest: the strings in it; nothing is added when there are none. */
const indexKeysOf = (opts: { value: unknown }): Pick<IAtlasProject, 'indexKeys'> => {
  const index = WireValue.recordOf({ value: WireValue.recordOf({ value: opts.value }).index });
  const keys = (Array.isArray(index.keys) ? index.keys : []).filter((key): key is string => {
    return typeof key === 'string' && key.length > 0;
  });

  return keys.length === 0 ? {} : { indexKeys: keys };
};

const presetsOf = (opts: { value: unknown }): Pick<IAtlasProject, 'presets'> => {
  const presets = (Array.isArray(opts.value) ? opts.value : []).flatMap((item): IAtlasPreset[] => {
    const entry = WireValue.recordOf({ value: item });
    const spec = WireValue.stringOf({ value: entry.spec });
    const summary = WireValue.stringOf({ value: entry.summary });
    const lib = WireValue.stringOf({ value: entry.lib });
    const shared = WireValue.stringOf({ value: entry.shared });

    return spec === undefined ||
      summary === undefined ||
      (entry.side !== 'backend' && entry.side !== 'frontend')
      ? []
      : [
          {
            spec,
            side: entry.side,
            summary,
            ...(lib === undefined ? {} : { lib }),
            ...(shared === undefined ? {} : { shared }),
          },
        ];
  });

  return presets.length === 0 ? {} : { presets };
};

/** `release.legacyTagPatterns` as strings; nothing when the manifest has none (an older one). */
const legacyTagPatternsOf = (opts: { value: unknown }): { legacyTagPatterns?: string[] } => {
  const patterns = (Array.isArray(opts.value) ? opts.value : []).filter(
    (entry): entry is string => {
      return typeof entry === 'string';
    },
  );

  return patterns.length === 0 ? {} : { legacyTagPatterns: patterns };
};

/** `root` when given (`--root`), else the one `vulcan atlas` or `vulcan okf` named, else the working directory. */
const projectRoot = (opts: { root?: string }): string => {
  return resolve(opts.root ?? process.env[ROOT_ENV] ?? process.cwd());
};

/** The manifest `vulcan atlas` or `vulcan okf` handed over - only for the root it named. */
const handedManifest = (opts: { root: string }): string | undefined => {
  return resolve(process.env[ROOT_ENV] ?? process.cwd()) === opts.root
    ? process.env[MANIFEST_ENV]
    : undefined;
};

export class ProjectConfig {
  /** Whether `name` is an npm package name - what a symbols cache file and a registry URL are built from. */
  static isNpmPackageName(opts: { name: string }): boolean {
    return isNpmName(opts);
  }

  /**
   * A project from its manifest (`vulcan project sync` rendered it from a validated config): defaults for
   * anything absent, every path absolute. A schemaVersion this atlas does not read fails loudly.
   * `source` names a fetched source in an error; a project names itself.
   */
  static toAtlasProject(opts: { root: string; manifest: unknown; source?: string }): IAtlasProject {
    const manifest = WireValue.recordOf({ value: opts.manifest });
    const projectName = WireValue.stringOf({ value: manifest.name }) ?? basename(opts.root);
    const release = WireValue.recordOf({ value: manifest.release });
    const knowledge = WireValue.recordOf({ value: manifest.knowledge });
    const wiki = WireValue.stringOf({ value: knowledge.wiki });
    const changelogs = WireValue.stringOf({ value: knowledge.changelogs });
    const migrationFrom = WireValue.stringOf({ value: knowledge.migrationFrom });
    const datedUntil = WireValue.stringOf({ value: knowledge.datedUntil });

    // compared as text with the date of a dated file: anything but a plain day would silently decide wrong
    if (datedUntil !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(datedUntil)) {
      throw VulcanError.of({
        message: `atlas: ${opts.source ?? `project '${projectName}'`} - knowledge.datedUntil '${datedUntil}' is not a date (YYYY-MM-DD)`,
      });
    }

    const rawSiteURL = WireValue.stringOf({ value: knowledge.siteUrl });
    // a fetched manifest is data from elsewhere: only a plain web address becomes a link, normalized here once
    const parsedSiteURL =
      rawSiteURL === undefined ? undefined : SiteURL.parse({ value: rawSiteURL });

    if (parsedSiteURL !== undefined && 'problem' in parsedSiteURL) {
      throw VulcanError.of({
        message: `atlas: ${opts.source ?? `project '${projectName}'`} - knowledge.siteUrl ${parsedSiteURL.problem}`,
      });
    }

    const siteUrl = parsedSiteURL?.href;

    const codemodCommand = CodemodRunner.wordsOf({
      value: knowledge.codemodCommand,
      label: opts.source ?? `project '${projectName}'`,
    });

    if (manifest.schemaVersion !== MANIFEST_SCHEMA_VERSION) {
      throw VulcanError.of({
        message: `atlas: the manifest is schemaVersion ${String(manifest.schemaVersion)}; @venizia/vulcan-atlas reads ${MANIFEST_SCHEMA_VERSION} - upgrade @venizia/vulcan`,
      });
    }

    return {
      root: opts.root,
      name: projectName,
      packages: packagesOf({
        value: manifest.packages,
        label: opts.source ?? `project '${projectName}'`,
      }),
      ...layoutOf({ value: manifest.layout }),
      ...presetsOf({ value: manifest.presets }),
      tagPattern: WireValue.stringOf({ value: release.tagPattern }) ?? DEFAULT_TAG_PATTERN,
      ...legacyTagPatternsOf({ value: release.legacyTagPatterns }),
      ignoreTags: (Array.isArray(release.ignoreTags) ? release.ignoreTags : []).filter(
        (glob): glob is string => {
          return typeof glob === 'string';
        },
      ),
      typescriptFrom: opts.root,
      ...indexKeysOf({ value: manifest.atlas }),
      ...(WireValue.recordOf({ value: manifest.atlas }).prebuilt === false
        ? { prebuilt: false as const }
        : {}),
      ...downloadLimitOf({ value: manifest.atlas }),
      sources: (Array.isArray(manifest.sources) ? manifest.sources : []).flatMap((item) => {
        const source = WireValue.recordOf({ value: item });
        const name = WireValue.stringOf({ value: source.name });
        const repo = WireValue.stringOf({ value: source.repo });
        const pin =
          source.pin === SourcePins.INSTALLED || source.pin === SourcePins.REF
            ? source.pin
            : undefined;

        const ref = WireValue.stringOf({ value: source.ref }) ?? 'develop';

        // A name that could be read as a flag, and a repository or a ref that starts with '-', are not values a
        // command line can be given: the source is left out.
        return name === undefined ||
          repo === undefined ||
          !GitArgument.isSourceName({ value: name }) ||
          GitArgument.isOptionLike({ value: repo }) ||
          GitArgument.isOptionLike({ value: ref })
          ? []
          : [
              {
                name,
                repo,
                ref,
                ...(pin === undefined ? {} : { pin }),
              },
            ];
      }),
      knowledge: {
        bundle: resolve(
          opts.root,
          WireValue.stringOf({ value: knowledge.bundle }) ?? DEFAULT_BUNDLE,
        ),
        ...(wiki === undefined ? {} : { wiki: resolve(opts.root, wiki) }),
        ...(changelogs === undefined ? {} : { changelogs: resolve(opts.root, changelogs) }),
        migrationFrom,
        ...(datedUntil === undefined ? {} : { datedUntil }),
        ...(siteUrl === undefined ? {} : { siteUrl }),
        ...(codemodCommand.length === 0 ? {} : { codemodCommand }),
      },
    };
  }

  /** The descriptor of a folder, else the manifest of an older release; `undefined` when it has neither. */
  static manifestFileOf(opts: { dir: string }): string | undefined {
    return [MANIFEST_FILE, LEGACY_MANIFEST_FILE]
      .map((file) => {
        return join(opts.dir, file);
      })
      .find((file) => {
        return existsSync(file);
      });
  }

  /** Whether `root` is a project: `vulcan atlas` or `vulcan okf` handed its manifest over, or it carries one. */
  static hasAtlasProject(opts: { root?: string } = {}): boolean {
    const root = projectRoot(opts);

    return (
      handedManifest({ root }) !== undefined ||
      ProjectConfig.ownManifestFileOf({ dir: root }) !== undefined
    );
  }

  /** The manifest of the project atlas runs in: its descriptor or the file of an older release, else its local manifest (a project that publishes nothing has only that). */
  static ownManifestFileOf(opts: { dir: string }): string | undefined {
    const local = join(opts.dir, LOCAL_MANIFEST_FILE);

    return ProjectConfig.manifestFileOf(opts) ?? (existsSync(local) ? local : undefined);
  }

  /** The project's manifest: the one `vulcan atlas` or `vulcan okf` rendered fresh, else the committed file, else the local one. */
  static readAtlasProject(opts: { root?: string } = {}): IAtlasProject {
    const root = projectRoot(opts);
    const file = ProjectConfig.ownManifestFileOf({ dir: root });
    const text =
      handedManifest({ root }) ?? (file === undefined ? undefined : readFileSync(file, 'utf8'));

    if (text === undefined) {
      throw VulcanError.of({
        message: `atlas: no project manifest (${MANIFEST_FILE}) - run \`vulcan project sync\``,
      });
    }

    return ProjectConfig.toAtlasProject({ root, manifest: JSON.parse(text) });
  }

  /** The packages surface and symbols walk: the live ones, in release order. */
  static livePackageDirs(opts: { project: IAtlasProject }): string[] {
    const live = opts.project.packages
      .filter((entry) => {
        return !entry.retired;
      })
      .map((entry) => {
        return entry.dir;
      });

    if (live.length === 0) {
      throw VulcanError.of({
        message:
          'atlas: add packages to .configs/vulcan.config.* - the package directories under packages/, in release order',
      });
    }

    return live;
  }

  /** Where a package lives, from the root: the manifest's `path` (an application keeps them outside packages/). */
  static packagePathOf(opts: { project?: IAtlasProject; dir: string }): string {
    return (
      opts.project?.packages.find((entry) => {
        return entry.dir === opts.dir;
      })?.path ?? `packages/${opts.dir}`
    );
  }
}
