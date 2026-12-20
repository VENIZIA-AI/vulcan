import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ProfilePrompt } from '../commands/profile.command.ts';
import { ExitCodes, ProjectLayout, VULCAN_VERSION } from '../common/index.ts';
import { LayoutFolder } from '../common/layout-folder.ts';
import { ProjectScaffold } from '../init/index.ts';
import { TerminalCapability } from '../ui/index.ts';
import { Bunfig } from './bunfig.ts';
import { AppChecks } from './checks.ts';
import { AppSides, CreateFlags } from './common/index.ts';
import type {
  IAppsBlock,
  ILocatedPreset,
  INameField,
  IPresetSpec,
  TAppSide,
} from './common/index.ts';
import { Dockerignore } from './dockerignore.ts';
import { ProjectFile } from './files.ts';
import { LibPreset } from './lib-preset.ts';
import { askInTerminal, ProjectNames, SIDE_FIELDS } from './names.ts';
import { NextStep } from './next.ts';
import { ABORTED, WritePlan } from './plan.ts';
import { PresetMenu } from './preset-menu.ts';
import { Preset } from './preset.ts';
import { SubProcess } from './process.ts';
import { KeyChoice } from './project-key.ts';
import { PresetScratch } from './scratch.ts';
import { WorkspaceDocs } from './workspace-docs.ts';
import { PresetRecord, WorkspaceManifest } from './workspace.ts';

/** The VULCAN layer files; the knowledge index is rendered from the apps, not copied. */
const LAYER_FILES = [
  { path: 'AGENTS.md', template: 'AGENTS.md' },
  { path: '.agents/rules/README.md', template: 'rules.md' },
  { path: 'Makefile', template: 'Makefile' },
];

/** `make dev` is the one command the Done message promises; the shipped Makefile has no such target. */
const DEV_TARGET = '\ndev:\n\t@bun run dev\n';

const BASE_IGNORES = ['node_modules/', 'dist/', '*.tsbuildinfo'];

const fail = (opts: { message: string }): number => {
  process.stderr.write(`vulcan project init: ${opts.message}\n`);

  return ExitCodes.FAILURE;
};

/** A folder that holds anything, or is not a folder, is not a place to create a project. */
const isOccupied = (opts: { path: string }): boolean => {
  return (
    existsSync(opts.path) &&
    (!statSync(opts.path).isDirectory() || readdirSync(opts.path).length > 0)
  );
};

const appFields = (opts: { side?: TAppSide }): INameField[] => {
  return [
    ...(opts.side === undefined ? [] : [SIDE_FIELDS[opts.side]]),
    {
      key: 'app',
      flag: CreateFlags.APP,
      question: opts.side === undefined ? 'Name of the first app' : `Name of this ${opts.side} app`,
    },
    {
      key: 'shared',
      flag: CreateFlags.SHARED_DIR,
      question: 'Shared code folder (empty to skip)',
      optional: true,
      isPath: true,
    },
  ];
};

const writeMonorepo = (opts: {
  root: string;
  project: string;
  /** The key the project's flows are named by. */
  key: string;
  spec: IPresetSpec;
  /** `--preset` as the user typed it, recorded so the project can name it again. */
  presetValue: string;
  located: ILocatedPreset;
  folder: string;
  app: string;
  /** `@scope` for the app's package name; the folder stays bare. */
  scope: string | undefined;
  shared: string;
}): void => {
  const { root, project, key, spec, presetValue, located, folder, app, shared, scope } = opts;
  const packageOfApp = scope === undefined ? app : `${scope}/${app}`;
  const { preset, packageName, packageVersion } = located;
  const side = preset.side;
  const catalog = {
    ...preset.dependencies,
    ...preset.devDependencies,
    [packageName]: spec.packageName === undefined ? spec.range : packageVersion,
  };

  // First: every file formatted after it is formatted by these settings.
  ProjectFile.write({
    root,
    path: ProjectLayout.FORMAT_CONFIG,
    content: ProjectScaffold.renderTemplate({ template: 'fmt.toml', name: project }),
  });
  ProjectFile.write({
    root,
    path: 'package.json',
    content: WorkspaceManifest.renderRoot({
      project,
      workspaces: [`${folder}/*`, ...(shared === '' ? [] : [`${shared}/*`])],
      catalog,
      vulcanVersion: VULCAN_VERSION,
      root,
    }),
  });
  ProjectFile.write({
    root,
    path: '.gitignore',
    content: `${[...BASE_IGNORES, ...ProjectLayout.GITIGNORE_ENTRIES].join('\n')}\n`,
  });
  ProjectFile.write({ root, path: 'README.md', content: `# ${project}\n` });
  ProjectFile.write({ root, path: '.dockerignore', content: Dockerignore.render() });
  ProjectFile.write({ root, path: 'bunfig.toml', content: Bunfig.render() });

  if (shared !== '') {
    ProjectFile.write({ root, path: `${shared}/.gitkeep`, content: '' });
  }

  // The first app: nothing uses a port yet, and a frontend has no backend to proxy to.
  const appDirectory = join(root, folder, app);
  const written = Preset.copyFiles({
    located,
    target: appDirectory,
    tokens: {
      project,
      app,
      appPath: `${folder}/${app}`,
      devPort: String(preset.devPort),
      apiUrl: '',
    },
  });

  for (const path of written) {
    process.stderr.write(`  created  ${folder}/${app}/${path}\n`);
  }

  ProjectFile.write({
    root,
    path: `${folder}/${app}/package.json`,
    content: WorkspaceManifest.renderApp({
      app,
      name: packageOfApp,
      preset,
      presetPackage: { name: packageName, version: packageVersion },
      root,
    }),
  });

  for (const file of LAYER_FILES) {
    const content = ProjectScaffold.renderTemplate({ template: file.template, name: project });

    ProjectFile.write({
      root,
      path: file.path,
      content: file.path === 'Makefile' ? `${content}${DEV_TARGET}` : content,
    });
  }

  const block: IAppsBlock = {
    layout: { [side]: folder, ...(shared === '' ? {} : { shared }) },
    packages: [{ dir: app, name: packageOfApp, path: `${folder}/${app}` }],
    presets: [
      LibPreset.recordedOf({
        spec: PresetRecord.presetSpecOf({ value: presetValue, root, cwd: dirname(root) }),
        located,
      }),
    ],
    sources: preset.atlas,
  };

  const splitFiles = WorkspaceDocs.renderSplitConfig({ project, key, block });

  for (const file of splitFiles) {
    ProjectFile.write({ root, path: file.path, content: file.content });
  }

  ProjectFile.write({
    root,
    path: '.agents/knowledge/index.md',
    content: WorkspaceDocs.renderKnowledgeIndex({
      project,
      apps: [{ name: app, summary: preset.summary }],
    }),
  });
  ProjectFile.write({
    root,
    path: `.agents/knowledge/packages/${app}.md`,
    content: WorkspaceDocs.renderAppConcept({
      app: { name: app, side, folder },
      summary: preset.summary,
      presetPackage: packageName,
    }),
  });
};

const runCreate = async (opts: {
  cwd: string;
  args: string[];
  scratch: string;
}): Promise<number> => {
  const flagged = ProjectNames.readFlag({ args: opts.args, flag: CreateFlags.PRESET });

  if (flagged === undefined && !TerminalCapability.menusAvailable()) {
    return fail({ message: '--preset needs a value (a package name, or file:<path>)' });
  }

  // A new project has no config to list presets from: the official ones, or one typed.
  const askingSpec = flagged === undefined ? PresetMenu.askSpec({ recorded: [] }) : undefined;
  const typedSpec = await askingSpec;
  const presetValue = flagged ?? typedSpec?.trim();

  if (presetValue === undefined || presetValue === '') {
    return fail({ message: '--preset needs a value (a package name, or file:<path>)' });
  }

  const flaggedScope = ProjectNames.readScope({ args: opts.args });

  if (!flaggedScope.ok) {
    return fail({ message: flaggedScope.error });
  }

  const spec = Preset.parseSpec({ value: presetValue, cwd: opts.cwd });
  const interactive = process.stdin.isTTY === true;
  const first = await ProjectNames.resolve({
    fields: [
      { key: 'project', flag: CreateFlags.PROJECT, question: 'Project name (the monorepo folder)' },
    ],
    args: opts.args,
    interactive,
    ask: askInTerminal,
  });

  if (!first.ok) {
    return fail({ message: first.error });
  }

  const project = first.names.project;
  const root = join(opts.cwd, project);

  // Before any write: init only ever creates a project, so a folder with content is the user's.
  if (isOccupied({ path: root })) {
    return fail({
      message: `${project} exists and is not empty - init --preset only creates a new project`,
    });
  }

  const choice = KeyChoice.resolve({ args: opts.args, name: project, interactive });

  if (!choice.ok) {
    return fail({ message: choice.error });
  }

  if (choice.note !== undefined) {
    process.stderr.write(`${choice.note}\n`);
  }

  const isNpm = spec.packageName !== undefined;

  if (isNpm && SubProcess.isInstallSkipped()) {
    return fail({ message: 'an npm preset needs an install - use file: in tests' });
  }

  let located: ILocatedPreset;

  if (isNpm) {
    // Without a terminal nothing is asked, so a missing flag is refused before the network is used.
    if (!interactive) {
      const early = await ProjectNames.resolve({
        fields: appFields({}),
        args: opts.args,
        interactive,
        ask: askInTerminal,
      });

      if (!early.ok) {
        return fail({ message: early.error });
      }
    }

    // The side is known only once the package is read, so the preset is fetched before the rest is asked.
    const installed = await PresetScratch.installNpm({ scratch: opts.scratch, spec });

    if (installed !== ExitCodes.OK) {
      return installed;
    }

    const result = Preset.locate({ spec, root: opts.scratch });

    if (!result.ok) {
      return fail({ message: result.error });
    }

    located = result.located;
  } else {
    const result = Preset.locate({ spec, root });

    if (!result.ok) {
      return fail({ message: result.error });
    }

    located = result.located;
  }

  const rest = await ProjectNames.resolve({
    fields: appFields({ side: located.preset.side }),
    args: opts.args,
    interactive,
    ask: askInTerminal,
  });

  if (!rest.ok) {
    return fail({ message: rest.error });
  }

  const { folder, app, shared } = rest.names;
  const side = located.preset.side;
  // The flag of the side this preset does not build still counts when given: it names a folder too.
  const otherFlag =
    SIDE_FIELDS[side === AppSides.BACKEND ? AppSides.FRONTEND : AppSides.BACKEND].flag;
  const otherFolder = ProjectNames.readFlag({ args: opts.args, flag: otherFlag });
  const clash = ProjectNames.findFolderClash({
    folders: [
      { flag: SIDE_FIELDS[side].flag, value: folder },
      ...(otherFolder === undefined ? [] : [{ flag: otherFlag, value: otherFolder }]),
      ...(shared === '' ? [] : [{ flag: CreateFlags.SHARED_DIR, value: shared }]),
    ],
  });

  if (clash !== undefined) {
    return fail({ message: clash });
  }

  const overlaps = LayoutFolder.layoutOverlapProblems({
    layout: {
      [side]: folder,
      ...(shared === '' ? {} : { shared }),
      ...(otherFolder === undefined
        ? {}
        : { [side === AppSides.BACKEND ? 'frontend' : 'backend']: otherFolder }),
    },
  });

  // A folder inside another would give a package path two owners.
  if (overlaps.length > 0) {
    return fail({ message: overlaps.join('; ') });
  }

  // Optional, asked only where menus are drawn; a plain terminal and a script give --scope.
  const askingScope =
    flaggedScope.scope ??
    (TerminalCapability.menusAvailable() ? ProjectNames.askScope() : undefined);
  const scope = await askingScope;

  if (scope === null) {
    return fail({ message: ABORTED });
  }

  const warning = WorkspaceDocs.filePresetWarning({
    spec,
    packageName: located.packageName,
  });

  if (warning !== undefined) {
    process.stderr.write(`${warning}\n`);
  }

  const packageRow: [string, string][] =
    scope === undefined ? [] : [['package', `${scope}/${app}`]];
  const confirmed = await WritePlan.confirm({
    title: `Create ${project}`,
    lines: WritePlan.planLines({
      rows: [
        ['project', project],
        ['preset', `${located.packageName} ${located.packageVersion}`],
        [`${side} app`, `${folder}/${app}`],
        ...packageRow,
        ['shared', shared === '' ? '(none)' : shared],
      ],
    }),
  });

  if (!confirmed) {
    return fail({ message: ABORTED });
  }

  writeMonorepo({
    root,
    project,
    key: choice.key,
    spec,
    presetValue,
    located,
    folder,
    app,
    scope,
    shared,
  });

  for (const step of [
    () => {
      return SubProcess.runBun({ cwd: root, args: ['install'], label: 'bun install' });
    },
    () => {
      return SubProcess.runGitInit({ cwd: root });
    },
    // The installed CLI syncs, so the project is wired to the version it pins.
    () => {
      return SubProcess.runVulcan({ cwd: root, root, scope: 'project', action: 'sync' });
    },
    () => {
      return AppChecks.run({
        root,
        appDirectory: join(root, folder, app),
        checks: located.preset.checks,
      });
    },
  ]) {
    const code = await step();

    if (code !== ExitCodes.OK) {
      return code;
    }
  }

  // The preset's own port: nothing else is in this project yet, so it is the one the app listens on.
  process.stderr.write(
    NextStep.render({
      done: 'Done.',
      command: `cd ${project} && make dev`,
      apps: [{ port: located.preset.devPort, urls: located.preset.urls }],
    }),
  );
  await ProfilePrompt.offer({ root });

  return ExitCodes.OK;
};

export class Monorepo {
  static async create(opts: { cwd: string; args: string[] }): Promise<number> {
    return PresetScratch.withScratch({
      root: opts.cwd,
      run: (scratch) => {
        return runCreate({ ...opts, scratch });
      },
    });
  }
}
