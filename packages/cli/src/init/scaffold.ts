import { Glob } from 'bun';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import {
  BASE_DIRECTORY,
  ProjectFileReader,
  ProjectLayout,
  VULCAN_VERSION,
} from '../common/index.ts';
import { ConfigConstants, ConfigLoader, WorkspaceGlobs } from '../config/index.ts';
import { Bunfig } from '../create/bunfig.ts';
import { Dockerignore } from '../create/dockerignore.ts';
import { InitConstants, InitStatuses } from './common/index.ts';
import type { IInitEntry, IScaffoldFile } from './common/index.ts';

/** The atlas entry of the root `.mcp.json`, as `sync` writes it and `doctor` shows it. */
export const MCP_SERVER_HINT =
  '"atlas": { "command": "bun", "args": ["node_modules/.bin/vulcan", "atlas", "mcp", "--root", "."] }';

/** The files every project gets, apart from the config. */
const SCAFFOLD_FILES: IScaffoldFile[] = [
  { path: 'AGENTS.md', template: 'AGENTS.md' },
  { path: '.agents/rules/README.md', template: 'rules.md' },
  { path: '.agents/knowledge/index.md', template: 'knowledge-index.md' },
];

/** The lint config of a single-package project, read by `bun lint`. A workspaces project keeps one in each app. */
const LINT_CONFIG_FILES: IScaffoldFile[] = [
  { path: ProjectLayout.LINT_CONFIG, template: 'lint.toml' },
];

/** The format config of every project, read by `bun fmt`: one for the whole tree. */
const FORMAT_CONFIG_FILE: IScaffoldFile = {
  path: ProjectLayout.FORMAT_CONFIG,
  template: 'fmt.toml',
};

interface IScaffoldResult {
  entries: IInitEntry[];
  /** Packages to `bun add -d`, empty when everything is declared. */
  install: string[];
  /** What is left for the user, in order. */
  todo: string[];
}

interface IRootManifest {
  name?: unknown;
  workspaces?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

const readManifest = (opts: { root: string }): IRootManifest | undefined => {
  return ProjectFileReader.loggedJSON<IRootManifest>({
    file: join(opts.root, 'package.json'),
    note: 'is not valid JSON - using the directory name',
  });
};

/** The `package.json` name, or the directory name when there is none. */
const resolveProjectName = (opts: { root: string }): string => {
  const name = readManifest(opts)?.name;

  return typeof name === 'string' && name !== '' ? name : basename(opts.root);
};

const writeIfAbsent = (opts: { root: string; path: string; content: string }): IInitEntry => {
  const target = join(opts.root, opts.path);

  if (existsSync(target)) {
    return { status: InitStatuses.KEPT, subject: opts.path };
  }

  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, opts.content);

  return { status: InitStatuses.CREATED, subject: opts.path };
};

/** Writes the starter files of a project and detects workspace globs and the project name; used by `vulcan project init` and the create flows. */
export class ProjectScaffold {
  /** Whether the root `package.json` declares workspaces: the array form or `{ packages: [...] }`. */
  static declaresWorkspaces(opts: { root: string }): boolean {
    const workspaces = readManifest(opts)?.workspaces;

    return Array.isArray(workspaces) || (typeof workspaces === 'object' && workspaces !== null);
  }

  /** The root workspace globs, from either form; empty when there are none. */
  static readWorkspaceGlobs(opts: { root: string }): string[] {
    return WorkspaceGlobs.read(opts);
  }

  /**
   * Whether a workspace glob list covers the packages directly under `folder`: `folder/*` or
   * `folder/**`, with or without a leading `./`, or any glob that matches a package there
   * (`frontends/*\/*` covers `frontends/apps`).
   */
  static coversFolder(opts: { globs: string[]; folder: string }): boolean {
    return opts.globs.some((glob) => {
      const plain = glob.replace(/^\.\//, '');

      // A negation (`!backends/legacy`) excludes packages; it never covers a folder.
      if (plain.startsWith('!')) {
        return false;
      }

      return (
        plain === `${opts.folder}/*` ||
        plain === `${opts.folder}/**` ||
        new Glob(plain).match(`${opts.folder}/package-probe`)
      );
    });
  }

  /** The template with the project's name in it; the config's `project.key` line takes `key`, or goes when there is none. */
  static renderTemplate(opts: { template: string; name: string; key?: string }): string {
    const text = readFileSync(join(BASE_DIRECTORY, 'templates', opts.template), 'utf8').replaceAll(
      InitConstants.NAME_TOKEN,
      opts.name,
    );

    return opts.key === undefined
      ? text.replace(
          new RegExp(
            `^ *project: \\{ key: '${InitConstants.KEY_TOKEN.replace(/[{}]/g, '\\$&')}' \\},\\n`,
            'm',
          ),
          '',
        )
      : text.replaceAll(InitConstants.KEY_TOKEN, opts.key);
  }

  /** The project's name as init and sync take it: the root package name, unscoped. */
  static nameOf(opts: { root: string }): string {
    return resolveProjectName({ root: opts.root });
  }

  /**
   * The scripts a project needs to hand the configs to Bun, as `package.json` lines, without the ones it
   * declares: `lint` and `lint:fix` only where a `lint.toml` is written (a workspaces root has none), `fmt` always.
   * `--no-script` stops `bun lint` and `bun fmt` from running the script again. `lint:fix` leaves `arrow-body-style` out:
   * with an `oxlint.config.ts` Bun's fix for it drops the `as X` and `satisfies X` of an arrow body. `lint` still reports the rule.
   */
  static missingScripts(opts: {
    declared: Record<string, string> | undefined;
    isWorkspaces: boolean;
  }): string {
    const lint = `bun --config=${ProjectLayout.LINT_CONFIG} lint --no-script`;
    const wanted = [
      ...(opts.isWorkspaces
        ? []
        : [
            ['lint', lint],
            ['lint:fix', `${lint} --fix --rule=arrow-body-style:off`],
          ]),
      ['fmt', `bun --config=${ProjectLayout.FORMAT_CONFIG} fmt --no-script`],
    ];

    return wanted
      .filter(([name]) => {
        return !(opts.declared !== undefined && name in opts.declared);
      })
      .map(([name, command]) => {
        return `"${name}": "${command}"`;
      })
      .join(', ');
  }

  /** Scaffolds the project layer at `root`. Never overwrites: an existing file is kept and a needed edit becomes a hint; only `.gitignore` is appended to, line by line. */
  static scaffold(opts: { root: string; key?: string }): IScaffoldResult {
    const { root } = opts;
    const name = resolveProjectName({ root });
    const isWorkspaces = ProjectScaffold.declaresWorkspaces({ root });
    const entries: IInitEntry[] = (
      isWorkspaces
        ? [...SCAFFOLD_FILES, FORMAT_CONFIG_FILE]
        : [...SCAFFOLD_FILES, FORMAT_CONFIG_FILE, ...LINT_CONFIG_FILES]
    ).map((file) => {
      return writeIfAbsent({
        root,
        path: file.path,
        content: ProjectScaffold.renderTemplate({ template: file.template, name }),
      });
    });

    if (isWorkspaces) {
      entries.push({
        status: InitStatuses.SKIPPED,
        subject: `.configs/linters: a workspaces project keeps its lint.toml per app (apps/<name>/.configs/linters/); the template is node_modules/@venizia/vulcan/base/templates/lint.toml`,
      });
    }

    const config = ConfigLoader.findFile({ root });

    if (config === undefined) {
      // The config is split: the file composes the seven groups, each a module of .configs/vulcan/.
      for (const template of [ConfigConstants.FILE, ...ConfigConstants.SPLIT_MODULES]) {
        entries.push(
          writeIfAbsent({
            root,
            path: join(ConfigConstants.DIRECTORY, template),
            content: ProjectScaffold.renderTemplate({ template, name, key: opts.key }),
          }),
        );
      }
    } else {
      entries.push({ status: InitStatuses.KEPT, subject: relative(root, config) });
    }

    entries.push(writeIfAbsent({ root, path: '.dockerignore', content: Dockerignore.render() }));
    entries.push(writeIfAbsent({ root, path: 'bunfig.toml', content: Bunfig.render() }));

    const makefile = join(root, 'Makefile');

    if (!existsSync(makefile)) {
      entries.push(
        writeIfAbsent({
          root,
          path: 'Makefile',
          content: ProjectScaffold.renderTemplate({ template: 'Makefile', name }),
        }),
      );
    } else if (!readFileSync(makefile, 'utf8').includes(ProjectLayout.MAKE_INCLUDE_LINE)) {
      entries.push({
        status: InitStatuses.ADD,
        subject: `Makefile: ${ProjectLayout.MAKE_INCLUDE_LINE}`,
      });
    }

    const gitignore = join(root, '.gitignore');
    const existing = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
    const lines = existing.split('\n');
    // The last matching line wins in git, so secret lines appended after the user's own `.env` rules would override their negations.
    const hasEnvRule = lines.some((line) => {
      return /(^|[!/*])\.env/.test(line.trim()) && !line.startsWith('#');
    });
    const missingIgnores = ProjectLayout.GITIGNORE_ENTRIES.filter((entry) => {
      return (
        !lines.includes(entry) && !(hasEnvRule && ProjectLayout.SECRET_PATTERNS.includes(entry))
      );
    });

    if (missingIgnores.length > 0) {
      const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';

      writeFileSync(gitignore, `${existing}${separator}${missingIgnores.join('\n')}\n`);
      entries.push({
        status: InitStatuses.UPDATED,
        subject: `.gitignore: + ${missingIgnores.join(' ')}`,
      });
    }

    const manifest = readManifest({ root });
    const declared = { ...manifest?.dependencies, ...manifest?.devDependencies };
    const scripts = ProjectScaffold.missingScripts({ declared: manifest?.scripts, isWorkspaces });
    const install =
      ProjectLayout.STYLE_PACKAGE in declared
        ? []
        : [ProjectLayout.styleSpecOf({ version: VULCAN_VERSION })];
    const todo = [
      `describe the project in ${ConfigConstants.DEFAULT_KNOWLEDGE_BUNDLE}/index.md, then delete the ${ProjectLayout.SCAFFOLD_MARKER} line`,
      ...(hasEnvRule
        ? [
            `.gitignore has .env rules of its own and was left as it is: check that they ignore ${ProjectLayout.SECRET_PATTERNS.join(' ')} the way you want`,
          ]
        : []),
      ...entries
        .filter((entry) => {
          return entry.status === InitStatuses.ADD;
        })
        .map((entry) => {
          return `add ${entry.subject}`;
        }),
      ...(scripts === ''
        ? []
        : [
            `add the scripts that hand the configs to Bun, so bun lint and bun fmt use them: ${scripts}`,
          ]),
      `${ProjectLayout.VULCAN_COMMAND} project sync && ${ProjectLayout.VULCAN_COMMAND} project doctor`,
    ];

    return { entries, install, todo };
  }
}
