import { RecordValue } from '../common/record.ts';
import type { TConfigForm } from './common/types.ts';

/** Where each key of a group lands in the flat config the readers use: `to` is the flat top-level key, `inner` a key inside it. */
interface IGroupKey {
  to: string;
  inner?: string;
}

/**
 * The seven groups of the config's top level and the key each of their keys has in the flat config the commands read. The grouped
 * file is the public shape; `toFlat` turns it into the flat one before validation, so the schema, the layers and every reader stay as
 * they are. `guard` is one key that moves whole.
 */
export class ConfigGroups {
  static readonly GROUPS: Readonly<Record<string, Readonly<Record<string, IGroupKey>>>> = {
    project: {
      name: { to: 'name' },
      key: { to: 'project', inner: 'key' },
      layout: { to: 'layout' },
      packages: { to: 'packages' },
      presets: { to: 'presets' },
    },
    agent: {
      list: { to: 'agents' },
      hooksFolder: { to: 'hooksFolder' },
      packs: { to: 'packs' },
      rules: { to: 'rules' },
      digest: { to: 'digest' },
      owner: { to: 'owner' },
      claude: { to: 'claude' },
    },
    board: {
      events: { to: 'events' },
      page: { to: 'board' },
      provider: { to: 'provider' },
    },
    check: {
      doctor: { to: 'doctor' },
      commit: { to: 'commit' },
      layout: { to: 'doctor', inner: 'layout' },
    },
    common: {
      theme: { to: 'theme' },
      local: { to: 'local' },
      remove: { to: 'remove' },
    },
  };

  /**
   * The flat keys a shipped layer may set: what is generic or stack specific. A project's own facts (name, layout, packages,
   * owner, packs, agents) are not defaults.
   */
  static readonly SHIPPED = {
    claude: true,
    presets: true,
    atlas: true,
    digest: true,
    guard: true,
    commit: true,
    doctor: true,
    knowledge: true,
  } as const;

  /** `knowledge` keeps its own keys and takes `okf` and `atlas`; `guard` is the key `guard`. */
  static readonly KNOWLEDGE_TOOLS: readonly string[] = ['okf', 'atlas'];

  /**
   * Each flat prefix and the grouped one it has (`atlas` is `knowledge.atlas`, `doctor.layout` is `check.layout`, `board` is
   * `board.page`): the one table that `flatPathOf` and `groupedPathOf` read, the longest prefix first.
   */
  private static prefixes(): { flat: string; grouped: string }[] {
    return [
      ...Object.entries(ConfigGroups.GROUPS).flatMap(([group, keys]) => {
        return Object.entries(keys).map(([key, target]) => {
          return {
            flat: target.inner === undefined ? target.to : `${target.to}.${target.inner}`,
            grouped: `${group}.${key}`,
          };
        });
      }),
      { flat: 'knowledge', grouped: 'knowledge' },
      { flat: 'okf', grouped: 'knowledge.okf' },
      { flat: 'atlas', grouped: 'knowledge.atlas' },
      { flat: 'guard', grouped: 'guard' },
    ].sort((left, right) => {
      return right.flat.length - left.flat.length;
    });
  }

  private static retarget(opts: { path: string; from: TConfigForm }): string {
    const to = opts.from === 'flat' ? 'grouped' : 'flat';
    const own = ConfigGroups.prefixes()
      .map((entry) => {
        return { from: entry[opts.from], to: entry[to] };
      })
      .sort((left, right) => {
        return right.from.length - left.from.length;
      })
      .find((entry) => {
        return (
          opts.path === entry.from ||
          opts.path.startsWith(`${entry.from}.`) ||
          opts.path.startsWith(`${entry.from}[`)
        );
      });

    return own === undefined ? opts.path : `${own.to}${opts.path.slice(own.from.length)}`;
  }

  /** The grouped path of a flat dotted path (`atlas.sources[x]` is `knowledge.atlas.sources[x]`): what a message shows. */
  static groupedPathOf(opts: { path: string }): string {
    return ConfigGroups.retarget({ path: opts.path, from: 'flat' });
  }

  /** An entry of the form `<path>: <what>` (a `remove` that matched nothing) with the path in its grouped form. */
  static groupedEntryOf(opts: { entry: string }): string {
    const at = opts.entry.indexOf(': ');

    return at === -1
      ? opts.entry
      : `${ConfigGroups.groupedPathOf({ path: opts.entry.slice(0, at) })}${opts.entry.slice(at)}`;
  }

  /** The flat dotted path of a grouped one: where the merge and `remove` look. */
  static flatPathOf(opts: { path: string }): string {
    return ConfigGroups.retarget({ path: opts.path, from: 'grouped' });
  }

  /**
   * The grouped paths a shipped layer (the defaults, a pack) sets that it may not: a key whose flat place is not in `SHIPPED`.
   * `knowledge` may set its own keys and `atlas`, not `okf`. A group with no shipped key at all is named whole.
   */
  static strayOfShipped(opts: { value: Record<string, unknown> }): string[] {
    return Object.entries(opts.value).flatMap(([group, inner]) => {
      if (group === 'guard') {
        return [];
      }

      if (group === 'knowledge') {
        return RecordValue.isRecord(inner) && 'okf' in inner ? [`${group}.okf`] : [];
      }

      const keys = Object.hasOwn(ConfigGroups.GROUPS, group) ? ConfigGroups.GROUPS[group] : {};

      const isShipped = (key: string): boolean => {
        return Object.hasOwn(ConfigGroups.SHIPPED, keys[key]?.to ?? '');
      };

      if (!Object.keys(keys).some(isShipped)) {
        return [group];
      }

      // A key the group does not have is left to `toFlat`, which names it.
      return Object.keys(RecordValue.isRecord(inner) ? inner : {})
        .filter((key) => {
          return Object.hasOwn(keys, key) && !isShipped(key);
        })
        .map((key) => {
          return `${group}.${key}`;
        });
    });
  }

  /**
   * What a flat config's top-level keys became: each key that moved with the grouped path it is at now (`events` is `board.events`), and
   * the keys that are no config key at all. A key the two shapes share (`guard`, `knowledge`) is neither: it did not move.
   */
  static movesOf(opts: { value: Record<string, unknown> }): {
    moved: { key: string; to: string }[];
    unknown: string[];
  } {
    const known = new Set([
      ...Object.values(ConfigGroups.GROUPS).flatMap((keys) => {
        return Object.values(keys).map((target) => {
          return target.to;
        });
      }),
      ...ConfigGroups.KNOWLEDGE_TOOLS,
      'knowledge',
      'guard',
    ]);
    const grouped = new Set(ConfigGroups.names());
    const keys = Object.keys(opts.value).filter((key) => {
      return !grouped.has(key);
    });

    const to = (key: string): string => {
      return key === 'project' ? 'project.key' : ConfigGroups.groupedPathOf({ path: key });
    };

    const board = opts.value['board'];

    // `board` is a group too: with a key of the old page settings (`title`, `hostname`...) it is the flat one, and it is `board.page` now.
    if (
      RecordValue.isRecord(board) &&
      Object.keys(board).some((key) => {
        return !ConfigGroups.GROUPS['board'][key];
      })
    ) {
      keys.push('board');
    }

    return {
      moved: keys
        .filter((key) => {
          return known.has(key) && to(key) !== key;
        })
        .map((key) => {
          return { key, to: to(key) };
        }),
      unknown: keys.filter((key) => {
        return !known.has(key);
      }),
    };
  }

  /** A flat config back in its seven groups: the shape a project writes, for what a command shows. */
  static toGrouped(opts: { flat: Record<string, unknown> }): Record<string, unknown> {
    const { flat } = opts;
    const targets = Object.values(ConfigGroups.GROUPS).flatMap((keys) => {
      return Object.values(keys);
    });

    const read = ({ to, inner }: IGroupKey): unknown => {
      const value = flat[to];

      if (inner !== undefined) {
        return RecordValue.isRecord(value) ? value[inner] : undefined;
      }

      if (!RecordValue.isRecord(value)) {
        return value;
      }

      // A key that has a grouped place of its own (`doctor.layout` is `check.layout`) is not shown twice.
      const taken = targets.flatMap((target) => {
        return target.to === to ? [target.inner] : [];
      });

      return Object.fromEntries(
        Object.entries(value).filter(([key]) => {
          return !taken.includes(key);
        }),
      );
    };

    const group = (name: string): Record<string, unknown> => {
      return Object.fromEntries(
        Object.entries(ConfigGroups.GROUPS[name] ?? {}).map(([key, target]) => {
          return [key, read(target)];
        }),
      );
    };

    const remove = flat['remove'];
    const knowledge = flat['knowledge'];

    return {
      project: group('project'),
      agent: group('agent'),
      guard: flat['guard'],
      board: group('board'),
      knowledge: {
        ...(RecordValue.isRecord(knowledge) ? knowledge : {}),
        okf: flat['okf'],
        atlas: flat['atlas'],
      },
      check: group('check'),
      common: {
        ...group('common'),
        remove: RecordValue.isRecord(remove)
          ? Object.fromEntries(
              Object.entries(remove).map(([path, items]) => {
                return [ConfigGroups.groupedPathOf({ path }), items];
              }),
            )
          : remove,
      },
    };
  }

  static names(): string[] {
    return ['project', 'agent', 'guard', 'board', 'knowledge', 'check', 'common'];
  }

  /**
   * Whether a config is written in the flat shape: it has a top-level key that exists only there (`agents`, `okf`, `events`...), or a
   * `board` with a key of the old page settings. A config with only keys the two shapes share is read as grouped (it means the same).
   */
  static isFlat(opts: { value: Record<string, unknown> }): boolean {
    const board = opts.value['board'];

    return ConfigGroups.isFlatKeys({
      keys: Object.keys(opts.value),
      boardKeys: RecordValue.isRecord(board) ? Object.keys(board) : [],
    });
  }

  /** The one shape rule: a top-level key outside the groups, or a `board` holding old page keys. */
  static isFlatKeys(opts: { keys: string[]; boardKeys: string[] }): boolean {
    const grouped = ConfigGroups.names();

    return (
      opts.keys.some((key) => {
        return !grouped.includes(key);
      }) ||
      opts.boardKeys.some((key) => {
        return !(key in ConfigGroups.GROUPS['board']);
      })
    );
  }

  /**
   * A grouped config as the flat one: each group's keys moved to their flat places. A key a group does not have, or a group that is
   * not an object, is an issue named by its grouped path (a typo is an error, as it is in the flat shape).
   */
  static toFlat(opts: { value: Record<string, unknown> }): {
    flat: Record<string, unknown>;
    issues: string[];
  } {
    const flat: Record<string, unknown> = {};
    const issues: string[] = [];

    const put = (key: string, inner: string | undefined, value: unknown): void => {
      if (inner === undefined) {
        const existing = flat[key];

        // `check.layout` may have been put into `doctor` before `check.doctor`: the keys of both stay.
        flat[key] =
          RecordValue.isRecord(existing) && RecordValue.isRecord(value)
            ? { ...value, ...existing }
            : value;

        return;
      }

      const into = RecordValue.isRecord(flat[key]) ? flat[key] : {};

      flat[key] = { ...into, [inner]: value };
    };

    const valueEntries = Object.entries(opts.value);

    for (const [group, value] of valueEntries) {
      if (group === 'guard') {
        flat['guard'] = value;
        continue;
      }

      if (value === undefined) {
        continue;
      }

      if (!RecordValue.isRecord(value)) {
        issues.push(`${group}: expected an object`);
        continue;
      }

      if (group === 'knowledge') {
        const { okf, atlas, ...own } = value;

        // An empty `knowledge` (the pack writes one) sets nothing: the schema's defaults stand, as when the key is left out.
        if (Object.keys(own).length > 0) {
          flat['knowledge'] = own;
        }

        if ('okf' in value) {
          flat['okf'] = okf;
        }

        if ('atlas' in value) {
          flat['atlas'] = atlas;
        }

        continue;
      }

      const keys = ConfigGroups.GROUPS[group];

      const innerEntries = Object.entries(value);

      for (const [key, inner] of innerEntries) {
        const target = keys?.[key];

        if (target === undefined) {
          issues.push(
            `${group}.${key}: not a key of ${group} (one of ${Object.keys(keys ?? {}).join(', ')})`,
          );
          continue;
        }

        if (
          group === 'check' &&
          key === 'doctor' &&
          RecordValue.isRecord(inner) &&
          'layout' in inner
        ) {
          issues.push('check.doctor.layout: the layout check is `check.layout`');
          continue;
        }

        put(
          target.to,
          target.inner,
          group === 'common' && key === 'remove' && RecordValue.isRecord(inner)
            ? Object.fromEntries(
                Object.entries(inner).map(([path, items]) => {
                  return [ConfigGroups.flatPathOf({ path }), items];
                }),
              )
            : inner,
        );
      }
    }

    return { flat, issues };
  }
}
