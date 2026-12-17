import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { ProjectLayout } from '../../common/index.ts';
import { HookConstants, ProjectTmp } from '../../hooks/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const HOOK = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'session-start.ts');

describe('ProjectTmp.projectOf', () => {
  test('is the tmp folder of the local layout every other command reads', () => {
    expect(HookConstants.PROJECT_TMP).toBe(ProjectLayout.TMP_DIRECTORY);
    expect(
      ProjectLayout.LOCAL_LAYOUT.map((entry) => {
        return entry.name;
      }),
    ).toContain('tmp');
  });

  test('is .agents/tmp of the project, absolute', () => {
    expect(ProjectTmp.projectOf({ root: '/work/acme' })).toBe('/work/acme/.agents/tmp');
  });
});

describe('ProjectTmp.exportProjectTmp', () => {
  const envFileOf = (): string => {
    return join(createProject({ files: {} }), 'env-file.sh');
  };

  test('appends one export of TMPDIR to the file the harness sources, and makes the folder', () => {
    const root = createProject({ files: {} });
    const envFile = join(root, 'env-file.sh');

    writeFileSync(envFile, 'export KEEP=1\n');

    expect(ProjectTmp.exportProjectTmp({ root, envFile })).toBe(true);
    expect(readFileSync(envFile, 'utf8')).toBe(
      `export KEEP=1\nexport TMPDIR='${join(root, '.agents/tmp')}'\n`,
    );
    expect(existsSync(join(root, '.agents/tmp'))).toBe(true);
  });

  test('does nothing without a file: another agent, or a run outside Claude Code', () => {
    const root = createProject({ files: {} });

    expect(ProjectTmp.exportProjectTmp({ root, envFile: undefined })).toBe(false);
    expect(ProjectTmp.exportProjectTmp({ root, envFile: '' })).toBe(false);
    expect(existsSync(join(root, '.agents/tmp'))).toBe(false);
  });

  test('the line is shell-safe: a path with a space or a quote still gives that exact folder', () => {
    const base = createProject({ files: {} });
    const root = join(base, "my project's folder");
    const envFile = envFileOf();

    mkdirSync(root, { recursive: true });
    expect(ProjectTmp.exportProjectTmp({ root, envFile })).toBe(true);

    const shell = SpawnUtility.spawnSyncBounded({
      cmd: ['sh', '-c', `. '${envFile}'; printf '%s' "$TMPDIR"`],
      stdout: 'pipe',
    });

    expect(shell.stdout.toString()).toBe(join(root, '.agents/tmp'));
  });

  test('a path with a newline is refused, not written: a line of shell must never come from a folder name', () => {
    const base = createProject({ files: {} });
    const root = join(base, 'a\nb');
    const envFile = envFileOf();

    mkdirSync(root, { recursive: true });
    expect(ProjectTmp.exportProjectTmp({ root, envFile })).toBe(false);
    expect(existsSync(envFile)).toBe(false);
  });

  test('sourced by a shell, mktemp and node land in the project folder', () => {
    const root = createProject({ files: {} });
    const envFile = join(root, 'env-file.sh');

    ProjectTmp.exportProjectTmp({ root, envFile });

    const shell = SpawnUtility.spawnSyncBounded({
      cmd: [
        'sh',
        '-c',
        `unset TMPDIR; . '${envFile}'; made=$(mktemp -d); printf '%s\\n' "$made"; ${JSON.stringify(process.execPath)} -e 'console.log(require("node:os").tmpdir())'`,
      ],
      stdout: 'pipe',
    });
    const [made, tmpdir] = shell.stdout.toString().trim().split('\n');

    expect(made.startsWith(join(root, '.agents/tmp'))).toBe(true);
    expect(tmpdir).toBe(join(root, '.agents/tmp'));
  });
});

describe('the session-start hook', () => {
  test('writes the export when Claude Code gives it a file, and still prints the digest', () => {
    const root = createProject({ files: {} });
    const envFile = join(root, 'env-file.sh');
    const child = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, HOOK],
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: root,
        CLAUDE_ENV_FILE: envFile,
        VULCAN_AUTO_CLEAN: 'off',
      },
      stdout: 'pipe',
    });

    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toContain('# VULCAN session');
    expect(readFileSync(envFile, 'utf8')).toBe(`export TMPDIR='${join(root, '.agents/tmp')}'\n`);
  });

  test('without CLAUDE_ENV_FILE it only prints the digest', () => {
    const root = createProject({ files: {} });
    const env: Record<string, string | undefined> = { ...process.env, CLAUDE_PROJECT_DIR: root };

    delete env.CLAUDE_ENV_FILE;

    const child = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, HOOK],
      env,
      stdout: 'pipe',
    });

    expect(child.exitCode).toBe(0);
    expect(existsSync(join(root, '.agents/tmp'))).toBe(false);
  });
});
