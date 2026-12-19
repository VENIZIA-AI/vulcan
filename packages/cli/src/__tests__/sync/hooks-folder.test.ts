import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { AgentConstants, CodexHooks, GuardHook, HooksFolder } from '../../agents/index.ts';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { wire } from '../events/wire.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const FOLDER = '.agents/guard';

const INSTALLED = 'node_modules/@venizia/vulcan';

interface ISettings {
  hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
}

const commandsOf = (settings: ISettings): string[] => {
  return Object.values(settings.hooks).flatMap((entries) => {
    return entries.flatMap((entry) => {
      return entry.hooks.map((hook) => {
        return hook.command;
      });
    });
  });
};

const syncSettings = (opts: { config: string }): { root: string; settings: ISettings } => {
  const root = createProject({
    files: {
      '.configs/vulcan.config.mts': opts.config,
      'AGENTS.md': '# x\n',
      // The pinned release has guard.ts, so sync writes the one new entry.
      [`${FOLDER}/${INSTALLED}/package.json`]: '{}',
      [`${FOLDER}/${INSTALLED}/base/hooks/guard.ts`]: '',
    },
  });
  const result = runCli({ args: ['project', 'sync'], cwd: root });

  expect(result.code).toBe(0);

  return {
    root,
    settings: JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')),
  };
};

const merged = (opts: { hooksFolder?: string; kind: 'codex' | 'antigravity' }): string => {
  const result =
    opts.kind === 'codex'
      ? CodexHooks.merge({ text: undefined, hooksFolder: opts.hooksFolder })
      : GuardHook.merge({ text: undefined, hooksFolder: opts.hooksFolder });

  if (!result.ok) {
    throw new Error(result.reason);
  }

  return result.text;
};

describe('HooksFolder.rewrite', () => {
  test('switches the installed folder as a whole segment and leaves other packages alone', () => {
    const text = `${INSTALLED}/base/hooks/a.ts ${INSTALLED} ${INSTALLED}-atlas/x ${INSTALLED}/`;

    expect(HooksFolder.rewrite({ text, hooksFolder: FOLDER })).toBe(
      `${FOLDER}/node_modules/@venizia/vulcan/base/hooks/a.ts ${FOLDER}/node_modules/@venizia/vulcan ${INSTALLED}-atlas/x ${FOLDER}/node_modules/@venizia/vulcan/`,
    );
    expect(HooksFolder.rewrite({ text, hooksFolder: undefined })).toBe(text);
  });
});

describe('agent.hooksFolder', () => {
  test('unset: no hook command of any agent names the alias', () => {
    const { settings } = syncSettings({ config: 'export default {};\n' });

    expect(commandsOf(settings).length).toBeGreaterThan(0);
    expect(JSON.stringify(settings)).not.toContain(FOLDER);
    expect(merged({ kind: 'codex' })).not.toContain(FOLDER);
    expect(merged({ kind: 'antigravity' })).not.toContain(FOLDER);
    expect(merged({ kind: 'codex' })).toBe(merged({ kind: 'codex', hooksFolder: undefined }));
  });

  test('set: every hook command of Claude, Codex and Antigravity runs from the alias', () => {
    const { settings } = syncSettings({
      config: `export default { agent: { hooksFolder: '${FOLDER}' } };\n`,
    });

    const hookCommands = commandsOf(settings);

    for (const command of hookCommands) {
      expect(command).not.toMatch(/(?<!\.agents\/guard\/)node_modules\/@venizia\/vulcan(?![\w@-])/);
    }

    expect(JSON.stringify(settings)).toContain(
      `${FOLDER}/node_modules/@venizia/vulcan/base/hooks/guard.ts`,
    );

    for (const kind of ['codex', 'antigravity'] as const) {
      const text = merged({ hooksFolder: FOLDER, kind });

      expect(text).toContain(`${FOLDER}/node_modules/@venizia/vulcan/base/hooks/`);
      expect(text).not.toMatch(/(?<!\.agents\/guard\/)node_modules\/@venizia\/vulcan(?![\w@-])/);
    }
  });

  test('the omp and pi extension is copied with the alias, and unchanged when the key is unset', () => {
    const template = readFileSync(
      join(BASE_DIRECTORY, AgentConstants.GUARD_EXTENSION_TEMPLATE),
      'utf8',
    );

    const copy = (config: string): string => {
      const root = createProject({
        files: { '.configs/vulcan.config.mts': config, 'AGENTS.md': '# x\n' },
      });

      expect(runCli({ args: ['project', 'sync', '--agents', 'omp'], cwd: root }).code).toBe(0);

      return readFileSync(join(root, '.omp/hooks/pre/vulcan-guards.ts'), 'utf8');
    };

    const pinned = copy(`export default { agent: { hooksFolder: '${FOLDER}' } };\n`);

    expect(copy('export default {};\n')).toBe(template);
    expect(pinned).toContain(`${FOLDER}/node_modules/@venizia/vulcan`);
    expect(pinned).not.toMatch(/(?<!\.agents\/guard\/)node_modules\/@venizia\/vulcan(?![\w@-])/);
  });

  test('another package name is refused by the config', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': "export default { agent: { hooksFolder: 'left-pad' } };\n",
        'AGENTS.md': '# x\n',
      },
    });

    expect(runCli({ args: ['project', 'sync'], cwd: root }).code).not.toBe(0);
  });

  test('the pinned copy missing: every call is denied with a message naming the alias, and only the repair lines pass', () => {
    const { root, settings } = syncSettings({
      config: `export default { agent: { hooksFolder: '${FOLDER}' } };\n`,
    });

    // The pin is lost after the sync (a clean, a failed install): the wrapper written for it still denies.
    rmSync(join(root, FOLDER, 'node_modules'), { recursive: true, force: true });

    const wrapper = (script: string): string => {
      const found = commandsOf(settings).find((command) => {
        return command.includes(script);
      });

      if (found === undefined) {
        throw new Error(`no ${script} hook in the settings`);
      }

      return found;
    };

    const run = (opts: { script: string; command: string }) => {
      return Bun.spawnSync({
        cmd: ['bash', '-c', wrapper(opts.script)],
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        cwd: root,
        stdin: new TextEncoder().encode(
          JSON.stringify(wire({ toolName: 'Bash', toolInput: { command: opts.command } })),
        ),
        stdout: 'pipe',
        stderr: 'pipe',
      });
    };

    const git = run({ script: 'guard.ts', command: 'git status' });
    const writes = run({ script: 'guard.ts', command: 'ls' });

    expect(git.exitCode).toBe(2);
    expect(git.stderr.toString()).toContain(`${FOLDER}/node_modules/@venizia/vulcan`);
    // One wrapper for every call: no git-line rule any more, so a call that names no git is denied too.
    expect(writes.exitCode).toBe(2);
    expect(writes.stderr.toString()).toContain(`${FOLDER}/node_modules/@venizia/vulcan`);
    // The repair lines pass: the install of the pinned copy, and sync.
    expect(run({ script: 'guard.ts', command: 'bun install' }).exitCode).toBe(0);
    expect(run({ script: 'guard.ts', command: `bun install --cwd ${FOLDER}` }).exitCode).toBe(0);
    expect(
      run({ script: 'guard.ts', command: 'bun node_modules/.bin/vulcan project sync' }).exitCode,
    ).toBe(0);
    expect(run({ script: 'guard.ts', command: 'bun install; rm -rf x' }).exitCode).toBe(2);
  });
});
