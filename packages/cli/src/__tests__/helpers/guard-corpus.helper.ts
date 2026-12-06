import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SPAWN_TIMEOUT_MS } from '@venizia/dev-configs/testing';
import { GUARD_MANIFEST_FILE, guardManifest } from './guard-manifest.helper.ts';
import { createProject } from './project.helper.ts';

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');

/** Where the golden answers of the guards live, and the calls that made them (made on the branch before the guards moved into one process). */
export const GUARD_GOLDEN_FILE = 'guard-golden.json';

/** The projects of the corpus, by what their manifest holds. */
export type TProjectKind =
  | 'plain'
  | 'held'
  | 'askPush'
  | 'runners'
  | 'commands'
  | 'denyOutside'
  | 'unreadable'
  | 'noManifest'
  | 'events';

const MANIFESTS = new Map<TProjectKind, string | undefined>([
  ['plain', guardManifest({ guard: {} })],
  ['held', guardManifest({ guard: { asks: 'deny' } })],
  ['askPush', guardManifest({ guard: { git: { askPush: ['release/*'] } } })],
  ['runners', guardManifest({ guard: { runners: { allow: ['ardor'] } } })],
  [
    'commands',
    guardManifest({
      guard: {
        writes: {
          commands: [
            { rule: 'V-W-03', what: 'a deploy to production', pattern: 'make deploy-prod' },
          ],
        },
      },
    }),
  ],
  ['denyOutside', guardManifest({ guard: { outside: 'deny' } })],
  ['unreadable', '{ nope'],
  ['noManifest', undefined],
  ['events', JSON.stringify({ schemaVersion: 1, events: { log: true } })],
]);

export interface IGuardCase {
  name: string;
  /** The old script that speaks for this call: the only one of the three that answers it. */
  bin: 'git' | 'outside' | 'writes';
  /** The project the call is made in (see `PROJECT_FILES`). */
  project: TProjectKind;
  /** Environment for the script, `__ROOT__` standing for the project folder. */
  env?: Record<string, string>;
  /** The agent sets no `CLAUDE_PROJECT_DIR`: the script finds the project from the event's cwd. */
  isRootUnset?: boolean;
  /** The Claude event, with `__ROOT__` for the project folder. */
  event: string;
}

const wire = (opts: { tool: string; input: Record<string, string> }): string =>
  JSON.stringify(
    Object.fromEntries([
      ['tool_name', opts.tool],
      ['tool_input', opts.input],
      ['cwd', '__ROOT__'],
    ]),
  );

const bash = (command: string): string => wire({ tool: 'Bash', input: { command } });

const file = (opts: { tool: string; key: string; path: string }): string =>
  wire({ tool: opts.tool, input: { [opts.key]: opts.path } });

const caseOf = (opts: {
  name: string;
  bin: IGuardCase['bin'];
  event: string;
  project?: IGuardCase['project'];
  env?: Record<string, string>;
  isRootUnset?: boolean;
}): IGuardCase => ({ ...opts, project: opts.project ?? 'plain' });

export const GUARD_CORPUS: IGuardCase[] = [
  caseOf({
    name: 'git: delete develop',
    bin: 'git',
    event: bash('git push origin --delete develop'),
  }),
  caseOf({ name: 'git: force-push main', bin: 'git', event: bash('git push -f origin main') }),
  caseOf({ name: 'git: reset hard asks', bin: 'git', event: bash('git reset --hard') }),
  caseOf({
    name: 'git: reset hard held',
    bin: 'git',
    event: bash('git reset --hard'),
    project: 'held',
  }),
  caseOf({
    name: 'git: force-push a feature asks',
    bin: 'git',
    event: bash('git push -f origin feat/x'),
  }),
  caseOf({
    name: 'git: pull request with no base',
    bin: 'git',
    event: bash('gh pr create --title x --body y'),
  }),
  caseOf({ name: 'git: a package run by name', bin: 'git', event: bash('bunx ardor codemod') }),
  caseOf({
    name: 'git: a program named by a variable',
    bin: 'git',
    event: bash('tool=git; $tool status'),
  }),
  caseOf({ name: 'git: status is not spoken for', bin: 'git', event: bash('git status --short') }),
  caseOf({ name: 'git: a line with no git', bin: 'git', event: bash('ls -la') }),
  caseOf({
    name: 'git: unreadable input asks',
    bin: 'git',
    event: 'git status but this is not json',
  }),
  caseOf({
    name: 'outside: touch in the system temp folder',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
  }),
  caseOf({
    name: 'outside: touch in the system temp folder, held',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
    project: 'held',
  }),
  caseOf({
    name: 'outside: redirect to /etc',
    bin: 'outside',
    event: bash('echo x > /etc/vulcan-golden'),
  }),
  caseOf({
    name: 'outside: hard link',
    bin: 'outside',
    event: bash('ln /etc/hostname vulcan-golden-link'),
  }),
  caseOf({
    name: 'outside: a target named by a variable',
    bin: 'outside',
    event: bash('echo x > $VULCAN_GOLDEN/a'),
  }),
  caseOf({
    name: 'outside: the agent scratchpad',
    bin: 'outside',
    event: bash('echo x > /tmp/claude-1000/s/abc/scratchpad/a'),
  }),
  caseOf({
    name: 'outside: Write outside the project',
    bin: 'outside',
    event: file({ tool: 'Write', key: 'file_path', path: '/var/tmp/vulcan-golden-never-created' }),
  }),
  caseOf({
    name: 'outside: Edit outside the project',
    bin: 'outside',
    event: file({ tool: 'Edit', key: 'file_path', path: '/var/tmp/vulcan-golden-never-created' }),
  }),
  caseOf({
    name: 'outside: NotebookEdit outside the project',
    bin: 'outside',
    event: file({ tool: 'NotebookEdit', key: 'notebook_path', path: '/var/tmp/golden.ipynb' }),
  }),
  caseOf({
    name: 'outside: Write to the manifest',
    bin: 'outside',
    event: file({
      tool: 'Write',
      key: 'file_path',
      path: '__ROOT__/.agents/local/vulcan.manifest.json',
    }),
  }),
  caseOf({
    name: 'outside: Write inside the project is not spoken for',
    bin: 'outside',
    event: file({ tool: 'Write', key: 'file_path', path: '__ROOT__/notes.txt' }),
  }),
  caseOf({ name: 'outside: a line inside the project', bin: 'outside', event: bash('ls -la') }),
  caseOf({ name: 'outside: unreadable input asks', bin: 'outside', event: 'this is not json' }),
  caseOf({
    name: 'writes: kubectl apply asks',
    bin: 'writes',
    event: bash('kubectl apply -f deploy.yaml'),
  }),
  caseOf({
    name: 'writes: kubectl apply held',
    bin: 'writes',
    event: bash('kubectl apply -f deploy.yaml'),
    project: 'held',
  }),
  caseOf({
    name: 'writes: docker compose up asks',
    bin: 'writes',
    event: bash('docker compose up -d'),
  }),
  caseOf({ name: 'writes: a line it does not know', bin: 'writes', event: bash('ls -la') }),
  caseOf({ name: 'writes: unreadable input asks', bin: 'writes', event: 'this is not json' }),
  // The paths the first corpus missed (S1 of the review of the pull request).
  caseOf({
    name: 'off: git and outside are silent',
    bin: 'git',
    event: bash('git push -f origin main'),
    env: { VULCAN_GUARDS: 'off' },
  }),
  caseOf({
    name: 'off: outside is silent',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
    env: { VULCAN_GUARDS: 'off' },
  }),
  caseOf({
    name: 'off: writes still asks',
    bin: 'writes',
    event: bash('kubectl apply -f deploy.yaml'),
    env: { VULCAN_GUARDS: 'off' },
  }),
  caseOf({
    name: 'git: a plain push to a branch the project lists asks',
    bin: 'git',
    event: bash('git push origin release/1.0'),
    project: 'askPush',
  }),
  caseOf({
    name: 'git: a runner the project allows passes',
    bin: 'git',
    event: bash('bunx ardor codemod'),
    project: 'runners',
  }),
  caseOf({
    name: 'git: a package swap is denied',
    bin: 'git',
    event: bash('bun add ./evil'),
  }),
  caseOf({
    name: 'git: a commit with the event log on',
    bin: 'git',
    event: bash('git commit -m x'),
    project: 'events',
  }),
  caseOf({
    name: 'git: held by the launch environment',
    bin: 'git',
    event: bash('git reset --hard'),
    env: { VULCAN_GUARD_ASKS: 'deny' },
  }),
  caseOf({
    name: 'git: held by a manifest that cannot be read',
    bin: 'git',
    event: bash('git reset --hard'),
    project: 'unreadable',
  }),
  caseOf({
    name: 'git: held by a missing manifest in a project with a config',
    bin: 'git',
    event: bash('git reset --hard'),
    project: 'noManifest',
  }),
  caseOf({
    name: 'git: a deny with a way out is not given the held note',
    bin: 'git',
    event: bash('gh pr create --title x --body y'),
    project: 'held',
  }),
  caseOf({
    name: 'outside: a deny where the project denies outside writes',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
    project: 'denyOutside',
  }),
  caseOf({
    name: 'outside: a write to a file the guards read through bash',
    bin: 'outside',
    event: bash('echo x > .claude/settings.json'),
  }),
  caseOf({
    name: 'outside: a hard link and a second write outside',
    bin: 'outside',
    event: bash('ln /etc/hostname vulcan-golden-link; echo x > /etc/vulcan-golden-two'),
  }),
  caseOf({
    name: 'outside: an unread target and a read one',
    bin: 'outside',
    event: bash('echo x > $VULCAN_GOLDEN/a; echo y > /etc/vulcan-golden-three'),
  }),
  caseOf({
    name: 'outside: MultiEdit outside the project',
    bin: 'outside',
    event: file({
      tool: 'MultiEdit',
      key: 'file_path',
      path: '/var/tmp/vulcan-golden-never-created',
    }),
  }),
  caseOf({
    name: 'outside: held by the launch environment',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
    env: { VULCAN_GUARD_ASKS: 'deny' },
  }),
  caseOf({
    name: 'outside: no CLAUDE_PROJECT_DIR, the project is the event cwd',
    bin: 'outside',
    event: bash('touch /var/tmp/vulcan-golden-never-created'),
    isRootUnset: true,
  }),
  caseOf({
    name: 'writes: a command the project lists asks',
    bin: 'writes',
    event: bash('make deploy-prod'),
    project: 'commands',
  }),
  caseOf({
    name: 'writes: more than twenty hits are counted',
    bin: 'writes',
    event: bash(
      Array.from({ length: 25 }, (_, index) => `kubectl apply -f a${index}.yaml`).join('; '),
    ),
  }),
  caseOf({
    name: 'writes: Cursor sets the project folder',
    bin: 'writes',
    event: bash('kubectl apply -f deploy.yaml'),
    env: { CURSOR_PROJECT_DIR: '__ROOT__' },
  }),
];

/** A project with the package installed and the manifest of `kind`. */
export const corpusProject = (opts: { kind: TProjectKind }): string => {
  const manifest = MANIFESTS.get(opts.kind);
  const root = createProject({
    files: {
      'package.json': '{}',
      ...(manifest === undefined
        ? { '.configs/vulcan.config.mts': 'export default {};' }
        : { [GUARD_MANIFEST_FILE]: manifest }),
    },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

/** Every project of the corpus, made once, by kind. */
export const corpusProjects = (): Record<string, string> =>
  Object.fromEntries([...MANIFESTS.keys()].map((kind) => [kind, corpusProject({ kind })]));

/** The environment of a case: the session's own guard switches are cleared, so a run in a held session cannot change an answer. */
const scriptEnv = (opts: { guard: IGuardCase; root: string }): Record<string, string> => {
  const own = Object.fromEntries(
    Object.entries(process.env).flatMap(([key, value]) =>
      value === undefined ||
      [
        'VULCAN_GUARDS',
        'VULCAN_GUARD_ASKS',
        'VULCAN_GUARD_OUTSIDE',
        'CURSOR_PROJECT_DIR',
        'CLAUDE_PROJECT_DIR',
      ].includes(key)
        ? []
        : [[key, value]],
    ),
  );
  const given = Object.fromEntries(
    Object.entries(opts.guard.env ?? {}).map(([key, value]) => [
      key,
      value.replaceAll('__ROOT__', opts.root),
    ]),
  );

  return {
    ...own,
    ...(opts.guard.isRootUnset === true ? {} : { CLAUDE_PROJECT_DIR: opts.root }),
    ...given,
  };
};

/** What the script of a case prints for it, the project folder written as `__ROOT__`. `script` and `args` say how to run it. */
export const answerOf = async (opts: {
  guard: IGuardCase;
  root: string;
  command: string[];
}): Promise<string> => {
  const child = Bun.spawn(opts.command, {
    cwd: opts.root,
    stdin: new TextEncoder().encode(opts.guard.event.replaceAll('__ROOT__', opts.root)),
    stdout: 'pipe',
    stderr: 'pipe',
    env: scriptEnv({ guard: opts.guard, root: opts.root }),
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const response = new Response(child.stdout);
  const stdout = await response.text();

  await child.exited;

  const printed = stdout.trim().replaceAll(opts.root, '__ROOT__');

  // The old scripts printed nothing for an allow; the one process prints an explicit allow, so an empty stdout is never read as one.
  return printed === '{"decision":"allow"}' ? '' : printed;
};

/**
 * The three scripts of before the guards moved into one process. `GUARD_OLD_BASE` names a checkout of the merge-base's `packages/cli` that the
 * golden file was made from; unset, the scripts of this checkout, which must print the same.
 */
export const oldScriptOf = (opts: { guard: IGuardCase }): string[] => [
  process.execPath,
  join(process.env.GUARD_OLD_BASE ?? PACKAGE_ROOT, 'base', 'hooks', `guard-${opts.guard.bin}.ts`),
];
