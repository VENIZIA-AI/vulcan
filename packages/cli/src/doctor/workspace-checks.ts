import { StderrLogger } from '@venizia/vulcan-okf';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ProjectFileReader, ProjectLayout, TextValue } from '../common/index.ts';
import { LayoutKeys, LayoutFolder } from '../common/layout-folder.ts';
import { ProjectScaffold } from '../init/index.ts';
import { ProjectPackages, WorkspacePackages, pathKeyOf } from '../config/index.ts';
import { DoctorChecks, DoctorConstants } from './common/index.ts';
import type { ICheckContext, IViolation, TDoctorCheck } from './common/index.ts';
import { Violations } from './violations.ts';

const hasStylePackage = (opts: { directory: string }): boolean => {
  const file = join(opts.directory, 'package.json');

  if (!existsSync(file)) {
    return false;
  }

  const manifest: {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } = JSON.parse(readFileSync(file, 'utf8'));

  return ProjectLayout.STYLE_PACKAGE in { ...manifest.dependencies, ...manifest.devDependencies };
};

const readScripts = (opts: { file: string }): Record<string, unknown> | undefined => {
  if (!existsSync(opts.file)) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(opts.file, 'utf8'));
    const scripts =
      typeof parsed === 'object' && parsed !== null && 'scripts' in parsed ? parsed.scripts : {};

    return typeof scripts === 'object' && scripts !== null ? { ...scripts } : {};
  } catch (error) {
    StderrLogger.note(`[readScripts] ${opts.file} | ${TextValue.messageOf({ error })}`);

    return undefined;
  }
};

const FMT_SECTION_ADVICE = `add a [fmt] table to ${ProjectLayout.FORMAT_CONFIG} (printWidth = 100, singleQuote = true, arrowParens = "always", flavor = "oxfmt"): without it bun fmt formats with Bun's defaults, not the shared style`;

const FMT_FLAVOR_ADVICE =
  'without it bun fmt uses its default style when oxfmt is not a dependency, and the output changes';

const OXFMT_LOADED_ADVICE = `bun fmt loads it and it overrides the [fmt] table of ${ProjectLayout.FORMAT_CONFIG} - delete it, or move its settings to [fmt]`;

/** The folders that can hold a package.json and an oxfmt config: the root, `packages/*` and every configured package. */
const formatOwners = (opts: ICheckContext): string[] => {
  return [
    ...new Set([
      '.',
      ...Violations.listDirectories({ directory: join(opts.root, 'packages') }).map((name) => {
        return join('packages', name);
      }),
      ...ProjectPackages.resolve({ config: opts.config })
        .filter((entry) => {
          return !entry.retired;
        })
        .map((entry) => {
          return relative(opts.root, join(opts.root, entry.path)) || '.';
        }),
    ]),
  ];
};

/** The checks of the packages of a project: the shared style, the scaffold, the layout folders, the workspace members and the format setup. */
export class WorkspaceChecks {
  /** The lint configs of one folder: `.configs/linters/lint.toml`, and the oxlint and ESLint configs of `.configs/lints/` before it. */
  private static lintConfigsOf(opts: { root: string; owner: string }): string[] {
    const toml = join(opts.owner, ProjectLayout.LINT_CONFIG);
    const directory = join(opts.owner, '.configs', DoctorConstants.LINT_CONFIG_FOLDER);
    const old = existsSync(join(opts.root, directory))
      ? readdirSync(join(opts.root, directory))
          .filter((file) => {
            return DoctorConstants.LINT_CONFIG_FILE.test(file);
          })
          .map((file) => {
            return join(directory, file);
          })
      : [];

    return [...(existsSync(join(opts.root, toml)) ? [toml] : []), ...old];
  }

  /** A lint config builds on the shared style when it names it, or, for a `lint.toml`, when the project file its `config` points at does. */
  private static buildsOnStyle(opts: { root: string; owner: string; file: string }): boolean {
    const text = ProjectFileReader.text({ file: join(opts.root, opts.file) });

    if (text.includes(ProjectLayout.STYLE_PACKAGE)) {
      return true;
    }

    const target = opts.file.endsWith('.toml')
      ? /^\s*config\s*=\s*["']([^"']+)["']/m.exec(text)?.[1]
      : undefined;

    return (
      target !== undefined &&
      ProjectFileReader.text({ file: join(opts.root, opts.owner, target) }).includes(
        ProjectLayout.STYLE_PACKAGE,
      )
    );
  }

  /**
   * Notes for a project still on the layout before `bun lint`: oxlint and ESLint configs under
   * `.configs/lints/` and no `lint.toml`, and `[fmt]` in the root `bunfig.toml` and no `fmt.toml`. Both
   * keep working and neither is a violation: the note names the new file.
   */
  static checkLayoutNotes(opts: ICheckContext): IViolation[] {
    const notes: IViolation[] = [];
    const owners = formatOwners(opts);

    for (const owner of owners) {
      const found = WorkspaceChecks.lintConfigsOf({ root: opts.root, owner });

      if (found.length > 0 && !found.includes(join(owner, ProjectLayout.LINT_CONFIG))) {
        notes.push(
          Violations.createViolation({
            check: DoctorChecks.STYLE,
            file: join(owner, '.configs', DoctorConstants.LINT_CONFIG_FOLDER),
            message: `oxlint and ESLint configs: Bun lints now (bun lint) with ${join(owner, ProjectLayout.LINT_CONFIG)}, whose config names a preset of ${ProjectLayout.STYLE_PACKAGE}`,
          }),
        );
      }
    }

    if (
      !existsSync(join(opts.root, ProjectLayout.FORMAT_CONFIG)) &&
      DoctorConstants.BUNFIG_FMT_SECTION.test(
        ProjectFileReader.text({ file: join(opts.root, 'bunfig.toml') }),
      )
    ) {
      notes.push(
        Violations.createViolation({
          check: DoctorChecks.FORMAT,
          file: 'bunfig.toml',
          message: `[fmt] still works here; its new place is ${ProjectLayout.FORMAT_CONFIG}, which a "fmt" script hands to Bun: bun --config=${ProjectLayout.FORMAT_CONFIG} fmt --no-script`,
        }),
      );
    }

    return notes;
  }

  /** The old copy of a setting that sits beside its new file: one of the two is read, so the other is a copy that can drift. */
  static checkDuplicates(opts: ICheckContext): IViolation[] {
    const warnings: IViolation[] = [];
    const owners = formatOwners(opts);

    if (
      existsSync(join(opts.root, ProjectLayout.FORMAT_CONFIG)) &&
      DoctorConstants.BUNFIG_FMT_SECTION.test(
        ProjectFileReader.text({ file: join(opts.root, 'bunfig.toml') }),
      )
    ) {
      warnings.push(
        Violations.createViolation({
          check: DoctorChecks.FORMAT,
          file: 'bunfig.toml',
          message: `[fmt] is also in ${ProjectLayout.FORMAT_CONFIG}, which the fmt script hands to Bun: delete the [fmt] table here`,
        }),
      );
    }

    for (const owner of owners) {
      const found = WorkspaceChecks.lintConfigsOf({ root: opts.root, owner });

      const toml = join(owner, ProjectLayout.LINT_CONFIG);
      const copies = found.filter((file) => {
        return file !== toml;
      });

      if (found.includes(toml)) {
        for (const file of copies) {
          warnings.push(
            Violations.createViolation({
              check: DoctorChecks.STYLE,
              file,
              message: `bun lint reads ${toml} only: delete this file`,
            }),
          );
        }
      }
    }

    return warnings;
  }

  /**
   * A folder with a `fmt.toml` or a `lint.toml` needs the script that hands it to Bun: without
   * `--config=<file>` a bare `bun fmt` or `bun lint` uses Bun's defaults and says nothing, and without
   * `--no-script` it runs the script again.
   */
  private static scriptWarnings(opts: ICheckContext): IViolation[] {
    const warnings: IViolation[] = [];
    const owners = formatOwners(opts);
    const targets: { script: string; config: string; check: TDoctorCheck }[] = [
      { script: 'fmt', config: ProjectLayout.FORMAT_CONFIG, check: DoctorChecks.FORMAT },
      { script: 'lint', config: ProjectLayout.LINT_CONFIG, check: DoctorChecks.STYLE },
    ];

    for (const owner of owners) {
      const manifest = join(owner, 'package.json');
      const scripts = readScripts({ file: join(opts.root, manifest) });

      if (scripts === undefined) {
        continue;
      }

      for (const target of targets) {
        const text = scripts[target.script];
        const command = `bun --config=${target.config} ${target.script} --no-script`;
        const hasConfig = existsSync(join(opts.root, owner, target.config));
        const isStandard =
          typeof text === 'string' &&
          text.includes(`--config=${target.config}`) &&
          text.includes(DoctorConstants.FMT_SCRIPT_FLAG);

        if (hasConfig && !isStandard) {
          warnings.push(
            Violations.createViolation({
              check: target.check,
              file: manifest,
              message: `${target.config} is here, but ${text === undefined ? `no "${target.script}" script hands it to Bun` : `the "${target.script}" script does not`}: a bare bun ${target.script} uses Bun's defaults and says nothing - add "${target.script}": "${command}"`,
            }),
          );
        } else if (
          !hasConfig &&
          target.script === 'fmt' &&
          text !== undefined &&
          !(typeof text === 'string' && text.includes(DoctorConstants.FMT_SCRIPT_FLAG))
        ) {
          warnings.push(
            Violations.createViolation({
              check: target.check,
              file: manifest,
              message: `defines a "fmt" script without ${DoctorConstants.FMT_SCRIPT_FLAG}: bun fmt runs it instead of formatting - make it "${command}", or rename it (the standard names are lint, lint:fix and fmt)`,
            }),
          );
        }
      }
    }

    return warnings;
  }

  /**
   * D9: the shared coding style - every lint config builds on it, and the package whose `.configs/`
   * holds the config declares it, or the root does. A project with no lint config declares it at the
   * root. Owners are `packages/*` and every configured package's `path`, such as `backends/kit`.
   */
  static checkStyle(opts: ICheckContext): IViolation[] {
    const violations: IViolation[] = [];
    const owners = [
      ...new Set([
        '.',
        ...Violations.listDirectories({ directory: join(opts.root, 'packages') }).map((name) => {
          return join('packages', name);
        }),
        ...ProjectPackages.resolve({ config: opts.config }).map((entry) => {
          return relative(opts.root, join(opts.root, entry.path)) || '.';
        }),
      ]),
    ];
    const isRootDeclared = hasStylePackage({ directory: opts.root });
    let lintConfigs = 0;

    for (const owner of owners) {
      const found = WorkspaceChecks.lintConfigsOf({ root: opts.root, owner });

      lintConfigs += found.length;

      if (
        found.length > 0 &&
        !isRootDeclared &&
        !hasStylePackage({ directory: join(opts.root, owner) })
      ) {
        violations.push(
          Violations.createViolation({
            check: DoctorChecks.STYLE,
            file: join(owner, 'package.json'),
            message: `add ${ProjectLayout.STYLE_PACKAGE} as a devDependency - here, or at the root`,
          }),
        );
      }

      for (const file of found) {
        if (!WorkspaceChecks.buildsOnStyle({ root: opts.root, owner, file })) {
          violations.push(
            Violations.createViolation({
              check: DoctorChecks.STYLE,
              file,
              message: file.endsWith('.toml')
                ? `build on the shared style: name a preset of ${ProjectLayout.STYLE_PACKAGE} in config, or point config at a project file that imports it`
                : `build on the shared style: import from ${ProjectLayout.STYLE_PACKAGE}`,
            }),
          );
        }
      }
    }

    if (lintConfigs === 0 && !isRootDeclared) {
      violations.push(
        Violations.createViolation({
          check: DoctorChecks.STYLE,
          file: 'package.json',
          message: `add ${ProjectLayout.STYLE_PACKAGE} as a devDependency`,
        }),
      );
    }

    return violations;
  }

  /**
   * The scaffold is filled in: `init` writes a config and a knowledge index to be edited, and a
   * project that never did would otherwise pass. A workspaces project declares its packages, and the
   * knowledge index drops the scaffold marker once it describes the project.
   */
  static checkScaffold(opts: ICheckContext): IViolation[] {
    const violations: IViolation[] = [];

    if (
      ProjectScaffold.declaresWorkspaces({ root: opts.root }) &&
      ProjectPackages.resolve({ config: opts.config }).length === 0
    ) {
      violations.push(
        Violations.createViolation({
          check: DoctorChecks.SCAFFOLD,
          file: opts.configFile,
          message:
            'package.json declares workspaces but the config lists no packages and none could be derived - give each workspace member a package.json with a name, or add packages: [{ dir, name, path }] in release order',
        }),
      );
    }

    const index = join(opts.config.knowledge.bundle, 'index.md');

    if (
      ProjectFileReader.text({ file: join(opts.root, index) }).includes(
        ProjectLayout.SCAFFOLD_MARKER,
      )
    ) {
      violations.push(
        Violations.createViolation({
          check: DoctorChecks.SCAFFOLD,
          file: index,
          message: `still the scaffold - describe the project, then delete the ${ProjectLayout.SCAFFOLD_MARKER} line`,
        }),
      );
    }

    return violations;
  }

  /** Apps sit in the folders the user named, and every named folder is a workspace. */
  static checkApps(opts: ICheckContext): IViolation[] {
    const layout = opts.config.layout;

    if (layout === undefined) {
      return [];
    }

    const globs = ProjectScaffold.readWorkspaceGlobs({ root: opts.root });
    const folders = LayoutKeys.ALL.flatMap((key) => {
      return LayoutFolder.layoutFoldersOf({ value: layout[key] }).map((folder) => {
        return { side: key, folder };
      });
    });
    // A folder under `other` is deliberately not managed: it need not be a workspace, only a package in it is allowed.
    const violations = folders
      .filter(({ side, folder }) => {
        return side !== LayoutKeys.OTHER && !ProjectScaffold.coversFolder({ globs, folder });
      })
      .map(({ side, folder }) => {
        return Violations.createViolation({
          check: DoctorChecks.APPS,
          file: 'package.json',
          message: `layout.${side} '${folder}' is not in package.json workspaces - add '${folder}/*'`,
        });
      });
    const names = folders.map(({ folder }) => {
      return folder;
    });
    // A package may be an `other` folder itself (a docs site at `docs`); a side folder only holds packages.
    const otherNames = folders
      .filter(({ side }) => {
        return side === LayoutKeys.OTHER;
      })
      .map(({ folder }) => {
        return folder;
      });

    const activePackages = ProjectPackages.resolve({ config: opts.config }).filter((item) => {
      return !item.retired;
    });

    for (const entry of activePackages) {
      if (entry.type === 'lib') {
        const parent = dirname(entry.path);

        // A library lives where the project keeps libraries; it only has to be a workspace.
        if (!ProjectScaffold.coversFolder({ globs, folder: parent })) {
          violations.push(
            Violations.createViolation({
              check: DoctorChecks.APPS,
              file: opts.configFile,
              message: `package ${entry.dir} lives at ${entry.path}, which no workspace glob covers - add '${parent}/*' to workspaces`,
            }),
          );
        }

        continue;
      }

      if (
        !names.some((folder) => {
          return entry.path.startsWith(`${folder}/`);
        }) &&
        !otherNames.includes(entry.path)
      ) {
        violations.push(
          Violations.createViolation({
            check: DoctorChecks.APPS,
            file: opts.configFile,
            message: `package ${entry.dir} lives at ${entry.path}, outside every layout folder (${names.join(', ')})`,
          }),
        );
      }
    }

    return violations;
  }

  /**
   * A workspace member of the root `package.json` that the config's `packages` list does not name: a package every table
   * keyed by `packages` (release tags, versions, the atlas) then misses. A member whose `package.json` is `"private": true` is never published, so it is not
   * expected in the list. A list that is derived from the workspaces
   * has none of those; the other warning is for the members that cannot be a package (a folder that is not a valid key, a
   * member with no valid name), each named with its reason, derived list or written. Retired entries count as named. Warnings.
   */
  static checkWorkspacePackages(opts: ICheckContext): IViolation[] {
    const named = new Set(
      ProjectPackages.resolve({ config: opts.config }).map((entry) => {
        return pathKeyOf({ path: entry.path });
      }),
    );
    const derived = WorkspacePackages.derive({ root: opts.root });
    const missing = derived.packages.filter((entry) => {
      return (
        !named.has(pathKeyOf({ path: entry.path })) &&
        !WorkspacePackages.isPrivate({ root: opts.root, folder: entry.path })
      );
    });
    const message = [
      missing.length === 0
        ? undefined
        : `${missing.length} workspace member(s) of the root package.json are not in packages: ${missing
            .map((entry) => {
              return `${entry.name} (${entry.path})`;
            })
            .join(', ')}. Add them, or delete \`packages\` so it is derived from the workspaces`,
      derived.skipped.length === 0
        ? undefined
        : `${derived.skipped.length} workspace member(s) cannot be a package and are left out: ${derived.skipped
            .map((entry) => {
              return `${entry.path} (${entry.reason})`;
            })
            .join(
              '; ',
            )}. Rename the folder or the package, or write \`packages\` with the dir you want`,
    ];

    return message.flatMap((text) => {
      return text === undefined
        ? []
        : [
            Violations.createViolation({
              check: DoctorChecks.WORKSPACE_PACKAGES,
              file: opts.configFile,
              message: text,
            }),
          ];
    });
  }

  /**
   * `bun fmt` reads the `[fmt]` table of `.configs/formatters/fmt.toml` when the `fmt` script passes it with
   * `--config` (and `--no-script`), and of the root `bunfig.toml` in a project made before it; without a
   * table it formats with Bun's defaults (width 80, double quotes) and rewrites a tree the shared style
   * formatted, and without `flavor = "oxfmt"` it formats like Prettier once oxfmt is not a dependency.
   * A `fmt` script that does not pass the config runs instead of the formatter, and an oxfmt config
   * `bun fmt` finds by itself overrides `[fmt]`; the `oxfmt.config.*` init used to write in
   * `.configs/formatters/` is read by nothing. Warnings, never failures: a project made before
   * `bun fmt` does not start failing.
   */
  static checkFormat(opts: ICheckContext): IViolation[] {
    const warnings: IViolation[] = [];
    const isOldFormat =
      !existsSync(join(opts.root, ProjectLayout.FORMAT_CONFIG)) &&
      DoctorConstants.BUNFIG_FMT_SECTION.test(
        ProjectFileReader.text({ file: join(opts.root, 'bunfig.toml') }),
      );
    const formatFile = isOldFormat ? 'bunfig.toml' : ProjectLayout.FORMAT_CONFIG;
    const formatPath = join(opts.root, formatFile);
    const formatText = ProjectFileReader.text({ file: formatPath });

    if (!existsSync(formatPath)) {
      warnings.push(
        Violations.createViolation({
          check: DoctorChecks.FORMAT,
          file: formatFile,
          message: `missing - ${FMT_SECTION_ADVICE}`,
        }),
      );
    } else if (!DoctorConstants.BUNFIG_FMT_SECTION.test(formatText)) {
      warnings.push(
        Violations.createViolation({
          check: DoctorChecks.FORMAT,
          file: formatFile,
          message: `no [fmt] section - ${FMT_SECTION_ADVICE}`,
        }),
      );
    } else if (!DoctorConstants.BUNFIG_FMT_FLAVOR.test(formatText)) {
      warnings.push(
        Violations.createViolation({
          check: DoctorChecks.FORMAT,
          file: formatFile,
          message: `[fmt] has no flavor = "oxfmt" - ${FMT_FLAVOR_ADVICE}`,
        }),
      );
    }

    const owners = formatOwners(opts);

    for (const owner of owners) {
      const formatters = join(owner, '.configs', 'formatters');

      const copy = join(owner, 'bunfig.toml');

      if (
        owner !== '.' &&
        DoctorConstants.BUNFIG_FMT_SECTION.test(
          ProjectFileReader.text({ file: join(opts.root, copy) }),
        )
      ) {
        warnings.push(
          Violations.createViolation({
            check: DoctorChecks.FORMAT,
            file: copy,
            message:
              'a [fmt] copy: the settings of the root decide, and a copy here can drift from them - delete the table',
          }),
        );
      }

      for (const file of DoctorConstants.OXFMT_AUTOLOADED_FILES) {
        if (existsSync(join(opts.root, owner, file))) {
          warnings.push(
            Violations.createViolation({
              check: DoctorChecks.FORMAT,
              file: join(owner, file),
              message: OXFMT_LOADED_ADVICE,
            }),
          );
        }
      }

      if (existsSync(join(opts.root, formatters))) {
        const formatterConfigs = readdirSync(join(opts.root, formatters)).filter((name) => {
          return DoctorConstants.OXFMT_CONFIG_FILE.test(name);
        });

        for (const file of formatterConfigs) {
          warnings.push(
            Violations.createViolation({
              check: DoctorChecks.FORMAT,
              file: join(formatters, file),
              message: `not used any more: bun fmt formats with the [fmt] table of ${ProjectLayout.FORMAT_CONFIG} - delete it`,
            }),
          );
        }
      }
    }

    warnings.push(...WorkspaceChecks.scriptWarnings(opts));

    return warnings;
  }
}
