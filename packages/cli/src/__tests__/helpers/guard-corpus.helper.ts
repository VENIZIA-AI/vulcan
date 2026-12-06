import { mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SPAWN_TIMEOUT_MS } from '@venizia/dev-configs/testing';
import { GUARD_MANIFEST_FILE, guardManifest } from './guard-manifest.helper.ts';
import { createProject } from './project.helper.ts';

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');

/** Where the golden answers of the guards live, and the calls that made them (made on the branch before the guards moved into one process). */
export const GUARD_GOLDEN_FILE = 'guard-golden.json';

export interface IGuardCase {
  name: string;
  /** The old script that speaks for this call: the only one of the three that answers it. */
  bin: 'git' | 'outside' | 'writes';
  /** The project: `held` has `guard.asks: deny`, so every ask is a deny. */
  project: 'plain' | 'held';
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
];

/** A project with the package installed and a manifest: `held` denies what would ask. */
export const corpusProject = (opts: { held: boolean }): string => {
  const root = createProject({
    files: {
      'package.json': '{}',
      [GUARD_MANIFEST_FILE]: guardManifest({ guard: opts.held ? { asks: 'deny' } : {} }),
    },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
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
    env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root },
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const response = new Response(child.stdout);
  const stdout = await response.text();

  await child.exited;

  return stdout.trim().replaceAll(opts.root, '__ROOT__');
};

/** The three scripts of before the guards moved into one process. */
export const oldScriptOf = (opts: { guard: IGuardCase }): string[] => [
  process.execPath,
  join(PACKAGE_ROOT, 'base', 'hooks', `guard-${opts.guard.bin}.ts`),
];
