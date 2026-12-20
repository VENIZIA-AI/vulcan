import { ConstClass } from '../../common/types.ts';
import { RuleConstants } from '../../rules/common/constants.ts';
import { ConfigGroups } from '../groups.ts';

/** What a package of the project is: an app, or a library other apps import. */
export class PackageTypes {
  static readonly APP = 'app';
  static readonly LIB = 'lib';
}

/** Which preset kind made a library: `lib` (may use the project's framework) or `shared` (depends on no framework). */
export class LibraryTypes extends ConstClass {
  static readonly LIB = 'lib';
  static readonly SHARED = 'shared';
}

/** The agents `vulcan project sync` writes adapters for. */
export class CodingAgents {
  static readonly CLAUDE = 'claude';

  /** The ids of `base/agents.json`, in its order; a test keeps the two in step. */
  static readonly SCHEME_SET = new Set<string>([
    this.CLAUDE,
    'omp',
    'codex',
    'cursor',
    'copilot-cli',
    'copilot-vscode',
    'antigravity',
    'pi',
  ]);

  static isValid(value: string): boolean {
    return this.SCHEME_SET.has(value);
  }
}

export class ConfigConstants {
  static readonly DIRECTORY = '.configs';
  /** The one config file name, under `.configs/`. */
  static readonly FILE = 'vulcan.config.mts';
  /** The modules `vulcan project init` splits the config into, under `.configs/`: the index the config imports and one per group. */
  static readonly SPLIT_MODULES = [
    'vulcan/index.mts',
    'vulcan/project.mts',
    'vulcan/agent.mts',
    'vulcan/guard.mts',
    'vulcan/board.mts',
    'vulcan/knowledge.mts',
    'vulcan/check.mts',
    'vulcan/common.mts',
  ];

  static readonly DEFAULT_KNOWLEDGE_BUNDLE = '.agents/knowledge';
  static readonly RULE_ID_PATTERN = new RegExp(`^${RuleConstants.ID_SOURCE}$`);
  /**
   * The arrays a shipped layer may add to and a project may `remove` from, each with the field that names an item of an array
   * of objects, or the fields that together name it (an acknowledgement is its `path` and its `types`, written `path|kind,kind`); `undefined`: the items are strings, named by themselves. One list for the merge and for the schema.
   */
  static readonly LAYERED_ARRAYS: Readonly<Record<string, string | string[] | undefined>> = {
    'claude.settings.permissions.allow': undefined,
    'claude.settings.permissions.ask': undefined,
    'claude.settings.permissions.deny': undefined,
    presets: 'spec',
    'atlas.sources': 'name',
    'digest.oftenDropped': undefined,
    'doctor.privateValues.acknowledged': ['path', 'types'],
  };
}

/** The placeholders a release template (`atlas.tagPattern`, `atlas.legacyTagPatterns`) knows; any other `<word>` would be read as literal text and match no tag. */
export class TemplatePlaceholders {
  static readonly ALLOWED = ['dir', 'version', 'issue', 'date'];
  private static readonly PATTERN = /<([^<>]*)>/g;

  /** The `<word>` placeholders of the template that are not allowed, each once, in the order they appear. */
  static unknownIn(opts: { template: string }): string[] {
    const found = [...opts.template.matchAll(TemplatePlaceholders.PATTERN)].map((match) => {
      return match[1] ?? '';
    });

    return [...new Set(found)].filter((word) => {
      return !TemplatePlaceholders.ALLOWED.includes(word);
    });
  }

  /** What the config error says: the placeholders it does not know, the ones it does, and what replaces `<package>`. */
  static problemOf(opts: { unknown: string[] }): string {
    const named = opts.unknown
      .map((word) => {
        return `<${word}>`;
      })
      .join(', ');
    const hint = opts.unknown.includes('package')
      ? ' <dir> replaces <package>: it is the package directory.'
      : '';
    const allowed = TemplatePlaceholders.ALLOWED.map((word) => {
      return `<${word}>`;
    }).join(', ');

    const verb = opts.unknown.length === 1 ? 'is not a placeholder' : 'are not placeholders';

    return `${named} ${verb} of a release template (${allowed}).${hint}`;
  }
}

/** The order `vulcan config format` gives the top-level keys of the config file; a key not listed goes after them, and `remove` always last. */
export class ConfigKeyOrder {
  static readonly KEYS: readonly string[] = [
    'name',
    'project',
    'agents',
    'hooksFolder',
    'packs',
    'rules',
    'digest',
    'owner',
    'layout',
    'packages',
    'presets',
    'guard',
    'commit',
    'events',
    'board',
    'knowledge',
    'okf',
    'atlas',
    'claude',
    'doctor',
    'local',
    'theme',
  ];

  static readonly LAST = 'remove';

  /** Where a key goes: its index in `KEYS`, after them when it is not listed, and `remove` last. */
  static rankOf(opts: { key: string }): number {
    if (opts.key === ConfigKeyOrder.LAST) {
      return ConfigKeyOrder.KEYS.length + 1;
    }

    const index = ConfigKeyOrder.KEYS.indexOf(opts.key);

    return index === -1 ? ConfigKeyOrder.KEYS.length : index;
  }

  /** Whether `keys` are in the order already. */
  static isOrdered(opts: { keys: string[] }): boolean {
    return opts.keys.every((key, index) => {
      return (
        index === 0 ||
        ConfigKeyOrder.rankOf({ key: opts.keys[index - 1] }) <= ConfigKeyOrder.rankOf({ key })
      );
    });
  }

  /** The seven groups of a grouped file, in order. */
  static readonly GROUPS: readonly string[] = [
    'project',
    'agent',
    'guard',
    'board',
    'knowledge',
    'check',
    'common',
  ];

  /** The keys of each group in order (`guard` is not listed: its keys stay as written); a key not listed goes after them, `remove` last. */
  static readonly INNER: Readonly<Record<string, readonly string[]>> = {
    project: ['name', 'key', 'layout', 'packages', 'presets'],
    agent: ['list', 'hooksFolder', 'packs', 'rules', 'digest', 'owner', 'claude'],
    board: ['events', 'page', 'provider'],
    knowledge: [
      'bundle',
      'wiki',
      'changelogs',
      'migrationFrom',
      'codemodCommand',
      'datedUntil',
      'siteUrl',
      'okf',
      'atlas',
    ],
    check: ['doctor', 'commit', 'layout'],
    common: ['theme', 'local', 'remove'],
  };

  /** Whether the keys are the flat shape's, by the same rule the config loader uses. */
  static isFlatShape(opts: { keys: string[]; boardKeys: string[] }): boolean {
    return ConfigGroups.isFlatKeys({ keys: opts.keys, boardKeys: opts.boardKeys });
  }

  /** Where a top-level key goes in a grouped file. */
  static groupRankOf(opts: { key: string }): number {
    const index = ConfigKeyOrder.GROUPS.indexOf(opts.key);

    return index === -1 ? ConfigKeyOrder.GROUPS.length : index;
  }

  /** Where a key goes inside a group; `remove` is last in every group that has it. */
  static innerRankOf(opts: { group: string; key: string }): number {
    const keys = ConfigKeyOrder.INNER[opts.group] ?? [];

    if (opts.key === ConfigKeyOrder.LAST) {
      return keys.length + 1;
    }

    const index = keys.indexOf(opts.key);

    return index === -1 ? keys.length : index;
  }
}

/** Where the codemod `config-groups` reads and writes, and the columns it indents to. */
export class CodemodConstants {
  /** The line width the formatter of the shared configs keeps. */
  static readonly LINE_WIDTH = 100;

  static readonly CONFIG_PATH = `${ConfigConstants.DIRECTORY}/${ConfigConstants.FILE}`;
  /** What ends a note whose line is not the one the file has after the run: which text the line counts in. */
  static readonly LINE_OF_PLANNED = ' (a line of the planned file, before its type names change)';
  static readonly LINE_BEFORE_RUN = ' (a line of the file before this run)';
  static readonly MODULES_DIRECTORY = `${ConfigConstants.DIRECTORY}/vulcan`;
  /** The modules a split writes (the groups and the earlier names), which can hold a part of the config whether it imports them or not. */
  static readonly STANDARD_MODULE_PATHS: readonly string[] = [
    'project',
    'agent',
    'guard',
    'board',
    'knowledge',
    'check',
    'common',
    'packages',
    'index',
  ].map((name) => {
    return `${this.MODULES_DIRECTORY}/${name}.mts`;
  });

  /** Where the properties sit in a group (inside `group: {`) and in a group module (inside `export const group = {`). */
  static readonly GROUP_COLUMN = 4;
  static readonly MODULE_COLUMN = 2;
  static readonly TOP_COLUMN = 2;
}

/** The two forms of a config path: the flat one the readers use, and the grouped one of the file. */
export class ConfigForms {
  static readonly FLAT = 'flat';
  static readonly GROUPED = 'grouped';
}
