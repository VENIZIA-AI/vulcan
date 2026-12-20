import { TypeScriptApi } from '@venizia/vulcan-atlas';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { GitFiles } from '../common/git-files.ts';
import { ExitCodes, ProjectLayout } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { ConfigCodemod } from '../config/codemod.ts';
import type { TCodemodResult } from '../config/common/index.ts';
import { ConfigTypesCodemod } from '../config/config-types.ts';
import { ConfigEventsStore } from '../config/events-store.ts';
import { ConfigEventsUse } from '../config/events-use.ts';
import { ConfigFormat } from '../config/format.ts';
import { ConfigConstants, ConfigGroups, ConfigLayers, ConfigLoader } from '../config/index.ts';
import { ConfigQuantities } from '../config/quantities.ts';
import { ConfigTypeNames } from '../config/type-names.ts';
import { ProjectScaffold } from '../init/scaffold.ts';
import { ProjectRules, RuleIdsCodemod, RulesTreeCodemod } from '../rules/index.ts';

const EFFECTIVE_FLAG = '--effective';

const DIFF_FLAG = '--diff';

const FORMAT_SUBCOMMAND = 'format';

const CODEMOD_SUBCOMMAND = 'codemod';

const CHECK_FLAG = '--check';

const CODEMOD_NAMES: readonly string[] = [
  ConfigCodemod.NAME,
  ConfigTypeNames.NAME,
  ConfigTypesCodemod.NAME,
  ConfigEventsUse.NAME,
  ConfigEventsStore.NAME,
  ConfigQuantities.NAME,
  RulesTreeCodemod.NAME,
  RuleIdsCodemod.NAME,
];

/** What a codemod reads, writes and deletes, from the project root: a folder (with a slash) or a file; the config codemods keep to `.configs/`. */
const RULES_TREE_ACCESS = {
  read: [ProjectRules.FILE, `${ProjectRules.FOLDER}/`, 'AGENTS.md'],
  write: [`${ProjectRules.FOLDER}/`, 'AGENTS.md', ProjectRules.FILE],
  remove: [ProjectRules.FILE, `${ProjectRules.FOLDER}/`],
};

/**
 * A rule file git ignores is never committed (a `build/` line in the .gitignore catches the build group): the group folder gets a
 * negation, and the output says so.
 */
const unignoreRules = (opts: { root: string; written: string[] }): void => {
  const ignored = GitFiles.ignored({ root: opts.root, paths: opts.written });
  const folders = [
    ...new Set(
      ignored.map((path) => {
        return path.split('/').slice(0, 3).join('/');
      }),
    ),
  ];

  if (folders.length === 0) {
    return;
  }

  const file = join(opts.root, '.gitignore');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const lines = folders
    .map((folder) => {
      return `!/${folder}/`;
    })
    .filter((line) => {
      return !text.split('\n').includes(line);
    });

  writeFileSync(
    file,
    `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`,
  );
  process.stdout.write(`.gitignore: ${lines.join(', ')} added, git ignored these rule files\n`);
};

/** After a rule file is deleted: its folders go while they are empty, up to `.agents/rules/` (the reverse codemod leaves none behind). */
const removeEmptyFolders = (opts: { root: string; from: string }): void => {
  let folder = opts.from;

  while (
    folder.startsWith(`${ProjectRules.FOLDER}/`) &&
    readdirSync(join(opts.root, folder)).length === 0
  ) {
    rmdirSync(join(opts.root, folder));
    folder = dirname(folder);
  }
};

/** Runs a one-shot task with one compiler process for all its parses, closed when the task ends, on an error too. */
const withCompiler = async (opts: { task: () => Promise<number> }): Promise<number> => {
  TypeScriptApi.share();

  try {
    const code = await opts.task();

    return code;
  } finally {
    await TypeScriptApi.close();
  }
};

/**
 * `vulcan config format [--check]`: puts the top-level keys of the config file in the order of `ConfigKeyOrder`, each with
 * its comments. `--check` writes nothing and exits 1 when a key would move.
 */
const runFormat = async (opts: ICommandContext): Promise<number> => {
  const rest = opts.args.slice(1);

  if (rest.length > 1 || (rest.length === 1 && rest[0] !== CHECK_FLAG)) {
    process.stderr.write(`vulcan config: format [${CHECK_FLAG}]\n`);

    return ExitCodes.USAGE;
  }

  const file = ConfigLoader.findFile({ root: opts.cwd });

  if (file === undefined) {
    process.stderr.write('vulcan config format: no .configs/vulcan.config.mts here\n');

    return ExitCodes.USAGE;
  }

  const result2 = await Bun.file(file).text();
  const result = await ConfigFormat.format({ text: result2, root: opts.cwd });

  if (!result.ok) {
    process.stderr.write(`vulcan config format: cannot order the keys: ${result.reason}\n`);

    return ExitCodes.USAGE;
  }

  if (result.moved.length === 0) {
    process.stdout.write('the keys of the config are in order\n');

    return ExitCodes.OK;
  }

  if (rest.length === 1) {
    process.stderr.write(
      `${result.moved.length} key(s) out of order: ${result.moved.join(', ')}; run \`${ProjectLayout.VULCAN_COMMAND} config format\`\nthe order: ${result.keys.join(', ')}\n`,
    );

    return ExitCodes.FAILURE;
  }

  await Bun.write(file, result.text);
  process.stdout.write(`moved ${result.moved.join(', ')}; the order: ${result.keys.join(', ')}\n`);

  return ExitCodes.OK;
};

/**
 * `vulcan config codemod <name> [<dir>] [--write]`, and `--list`: `config-groups` (the seven groups, with `--split`), `type-names`
 * and `config-types` and `events-use` (the ones with `--reverse`).
 * Without `--write` it only says what it would write; `migrate apply` runs it with `--write`. It reads and writes under `.configs/` of the
 * folder, and deletes only under `.configs/vulcan/`: a path that leaves them, by `..` or by a link, is refused before a file is touched.
 */
/** Whether `path` of `root`, with every link in it followed, is inside `folder` of `root` (a path that does not exist yet counts by its nearest folder). */
export const isInside = (opts: { root: string; path: string; folder: string }): boolean => {
  const base = join(opts.root, opts.folder);
  let at = resolve(opts.root, opts.path);

  while (!existsSync(at) && dirname(at) !== at) {
    at = dirname(at);
  }

  if (!existsSync(base)) {
    return resolve(opts.root, opts.path).startsWith(`${resolve(base)}${sep}`);
  }

  const real = realpathSync(at);
  const folder = realpathSync(base);

  return (
    resolve(opts.root, opts.path).startsWith(`${resolve(base)}${sep}`) &&
    (real === folder || real.startsWith(`${folder}${sep}`))
  );
};

/** Whether `path` of `root` is one of the `allowed` files, or inside one of its folders (an entry ending in a slash). */
export const isAllowed = (opts: { root: string; path: string; allowed: string[] }): boolean => {
  return opts.allowed.some((entry) => {
    return entry.endsWith('/')
      ? isInside({ root: opts.root, path: opts.path, folder: entry.slice(0, -1) })
      : opts.path === entry;
  });
};

const runCodemod = async (opts: ICommandContext): Promise<number> => {
  const rest = opts.args.slice(1);
  const flags = rest.filter((word) => {
    return word.startsWith('-');
  });
  const words = rest.filter((word) => {
    return !word.startsWith('-');
  });
  const unknown = flags.filter((flag) => {
    return !['--list', '--write', '--split', '--reverse'].includes(flag);
  });

  if (unknown.length > 0 || words.length > 2) {
    process.stderr.write(
      `vulcan config codemod: <${CODEMOD_NAMES.join('|')}> [<dir>] [--write] [--split] [--reverse] | --list\n`,
    );

    return ExitCodes.USAGE;
  }

  if (flags.includes('--list')) {
    // One name per line and nothing else: the changelog check reads the list as the names a codemod runner offers.
    process.stdout.write(`${CODEMOD_NAMES.join('\n')}\n`);

    return ExitCodes.OK;
  }

  const [name, directory = '.'] = words;

  if (name === undefined || !CODEMOD_NAMES.includes(name)) {
    process.stderr.write(
      `vulcan config codemod: unknown codemod '${name ?? ''}': the ones there are are ${CODEMOD_NAMES.join(', ')}\n`,
    );

    return ExitCodes.USAGE;
  }

  // `migrate apply` asks for this on a rollback. Exit 2 with the words `not reversible` is how a codemod says so to any
  // atlas, which then prints the step as manual.
  const isReverse = flags.includes('--reverse');

  if (
    isReverse &&
    ![
      ConfigTypesCodemod.NAME,
      ConfigEventsUse.NAME,
      RulesTreeCodemod.NAME,
      RuleIdsCodemod.NAME,
    ].includes(name)
  ) {
    process.stdout.write('not reversible: restore the config from git\n');

    return ExitCodes.USAGE;
  }

  if (name !== ConfigCodemod.NAME && flags.includes('--split')) {
    process.stderr.write(
      `vulcan config codemod: --split does not apply to ${name}: it renames where the names are; --split is for ${ConfigCodemod.NAME}\n`,
    );

    return ExitCodes.USAGE;
  }

  const root = resolve(opts.cwd, directory);
  // A file whose real path is outside the folder it is read from (a link out of `.configs/`) is not read.
  const reach =
    name === RulesTreeCodemod.NAME
      ? RULES_TREE_ACCESS
      : name === RuleIdsCodemod.NAME
        ? RuleIdsCodemod.ACCESS
        : undefined;
  const isRules = reach !== undefined;

  const read = (path: string): string | undefined => {
    return existsSync(join(root, path)) &&
      (isRules
        ? isAllowed({ root, path, allowed: reach?.read ?? [] })
        : isInside({ root, path, folder: ConfigConstants.DIRECTORY }))
      ? readFileSync(join(root, path), 'utf8')
      : undefined;
  };

  const runners: Record<string, () => Promise<TCodemodResult>> = {
    [ConfigCodemod.NAME]: () => {
      return ConfigCodemod.run({ root, read, split: flags.includes('--split') });
    },
    [ConfigTypeNames.NAME]: () => {
      return ConfigTypeNames.run({ root, read });
    },
    [ConfigTypesCodemod.NAME]: () => {
      return ConfigTypesCodemod.run({ root, read, isReverse });
    },
    [ConfigEventsUse.NAME]: () => {
      return ConfigEventsUse.run({ root, read, isReverse });
    },
    [ConfigEventsStore.NAME]: () => {
      return ConfigEventsStore.run({ root, read });
    },
    [ConfigQuantities.NAME]: () => {
      return ConfigQuantities.run({ root, read });
    },
    [RuleIdsCodemod.NAME]: () => {
      return Promise.resolve(
        RuleIdsCodemod.run({
          read,
          list: () => {
            return RuleIdsCodemod.filesOf({ root });
          },
          map: RuleIdsCodemod.mapOf({ isReverse }),
        }),
      );
    },
    [RulesTreeCodemod.NAME]: () => {
      return Promise.resolve(
        RulesTreeCodemod.run({
          root,
          read,
          list: () => {
            return ProjectRules.treeFiles({ root });
          },
          readme: ProjectScaffold.renderTemplate({ template: 'rules.md', name: basename(root) }),
          isReverse,
        }),
      );
    },
  };
  const result = await runners[name]();

  if (!result.ok) {
    process.stderr.write(`vulcan config codemod: nothing was written: ${result.reason}\n`);

    return ExitCodes.USAGE;
  }

  const isWriting = flags.includes('--write');
  const outside = result.changes.find((change) => {
    return isRules
      ? !isAllowed({
          root,
          path: change.path,
          allowed: change.text === undefined ? (reach?.remove ?? []) : (reach?.write ?? []),
        })
      : !isInside({
          root,
          path: change.path,
          folder:
            change.text === undefined
              ? `${ConfigConstants.DIRECTORY}/vulcan`
              : ConfigConstants.DIRECTORY,
        });
  });

  if (outside !== undefined) {
    process.stderr.write(
      `vulcan config codemod: nothing was written: ${outside.path} is ${isRules ? 'outside what this codemod may touch' : outside.text === undefined ? 'not under .configs/vulcan/, where it deletes' : 'not under .configs/, where it writes'}\n`,
    );

    return ExitCodes.USAGE;
  }

  for (const note of result.notes) {
    process.stdout.write(`${note}\n`);
  }

  for (const change of result.changes) {
    const verb = change.text === undefined ? 'delete' : 'write';

    process.stdout.write(`${isWriting ? verb : `would ${verb}`}  ${change.path}\n`);

    if (!isWriting) {
      continue;
    }

    if (change.text === undefined) {
      rmSync(join(root, change.path), { force: true });

      if (isRules) {
        removeEmptyFolders({ root, from: dirname(change.path) });
      }
    } else {
      mkdirSync(dirname(join(root, change.path)), { recursive: true });
      writeFileSync(join(root, change.path), change.text);
    }
  }

  if (isWriting && name === RulesTreeCodemod.NAME && !isReverse) {
    unignoreRules({
      root,
      written: result.changes.flatMap((change) => {
        return change.text === undefined || !change.path.startsWith(`${ProjectRules.FOLDER}/`)
          ? []
          : [change.path];
      }),
    });
  }

  return ExitCodes.OK;
};

/**
 * `vulcan config`: shows the config as the commands read it. `--effective` prints the merge of the shipped layers and the
 * project file as JSON, with the layer each value came from and the `remove` entries that matched nothing. `--diff` lists
 * what the project file says that a shipped layer already gives. Read-only.
 */
export const runConfigCommand = async (opts: ICommandContext): Promise<number> => {
  if (opts.args[0] === FORMAT_SUBCOMMAND) {
    return withCompiler({
      task: () => {
        return runFormat(opts);
      },
    });
  }

  if (opts.args[0] === CODEMOD_SUBCOMMAND) {
    return withCompiler({
      task: () => {
        return runCodemod(opts);
      },
    });
  }

  const wanted = opts.args.filter((arg) => {
    return arg === EFFECTIVE_FLAG || arg === DIFF_FLAG;
  });

  if (wanted.length !== 1 || opts.args.length !== 1) {
    process.stderr.write(
      `vulcan config: ${EFFECTIVE_FLAG}, ${DIFF_FLAG} or ${FORMAT_SUBCOMMAND} [${CHECK_FLAG}]\n`,
    );

    return ExitCodes.USAGE;
  }

  const loaded = await ConfigLoader.load({ root: opts.cwd });

  if (!loaded.ok) {
    process.stderr.write(`vulcan config: ${loaded.error}\n`);

    return ExitCodes.FAILURE;
  }

  if (wanted[0] === EFFECTIVE_FLAG) {
    process.stdout.write(
      `${JSON.stringify(
        {
          config: ConfigGroups.toGrouped({ flat: loaded.config }),
          from: Object.fromEntries(
            Object.entries(loaded.layers.merge.from).map(([path, layer]) => {
              return [ConfigGroups.groupedPathOf({ path }), layer];
            }),
          ),
          unmatchedRemove: loaded.layers.merge.unmatched.map((entry) => {
            return ConfigGroups.groupedEntryOf({ entry });
          }),
        },
        null,
        2,
      )}\n`,
    );

    return ExitCodes.OK;
  }

  const same = ConfigLayers.redundant({
    project: loaded.layers.project,
    below: loaded.layers.below,
  });

  process.stdout.write(
    same.length === 0
      ? 'nothing in the project config equals the shipped defaults\n'
      : `${same.length} value(s) of the project config equal the shipped defaults; delete them:\n${same
          .map((path) => {
            return `  ${ConfigGroups.groupedPathOf({ path })}`;
          })
          .join('\n')}\n`,
  );

  return ExitCodes.OK;
};
