import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentConstants, CodexHooks, GuardHook, HooksPackage } from '../../agents/index.ts';
import { BASE_DIRECTORY } from '../../common/index.ts';
import { wire } from '../events/wire.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const ALIAS = '@venizia/vulcan-guard';
const INSTALLED = 'node_modules/@venizia/vulcan';

interface ISettings {
  hooks: Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
}

const commandsOf = (settings: ISettings): string[] =>
  Object.values(settings.hooks).flatMap((entries) =>
    entries.flatMap((entry) => entry.hooks.map((hook) => hook.command)),
  );

const syncSettings = (opts: { config: string }): { root: string; settings: ISettings } => {
  const root = createProject({
    files: { '.configs/vulcan.config.mts': opts.config, 'AGENTS.md': '# x\n' },
  });
  const result = runCli({ args: ['project', 'sync'], cwd: root });

  expect(result.code).toBe(0);

  return {
    root,
    settings: JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')),
  };
};

const merged = (opts: { hooksPackage?: string }, kind: 'codex' | 'antigravity'): string => {
  const result =
    kind === 'codex'
      ? CodexHooks.merge({ text: undefined, ...opts })
      : GuardHook.merge({ text: undefined, ...opts });

  if (!result.ok) {
    throw new Error(result.reason);
  }

  return result.text;
};

describe('HooksPackage.rewrite', () => {
  test('switches the installed folder as a whole segment and leaves other packages alone', () => {
    const text = `${INSTALLED}/base/hooks/a.ts ${INSTALLED} ${INSTALLED}-atlas/x ${INSTALLED}/`;

    expect(HooksPackage.rewrite({ text, hooksPackage: ALIAS })).toBe(
      `node_modules/${ALIAS}/base/hooks/a.ts node_modules/${ALIAS} ${INSTALLED}-atlas/x node_modules/${ALIAS}/`,
    );
    expect(HooksPackage.rewrite({ text, hooksPackage: undefined })).toBe(text);
  });
});

describe('agent.hooksPackage', () => {
  test('unset: no hook command of any agent names the alias', () => {
    const { settings } = syncSettings({ config: 'export default {};\n' });

    expect(commandsOf(settings).length).toBeGreaterThan(0);
    expect(JSON.stringify(settings)).not.toContain(ALIAS);
    expect(merged({}, 'codex')).not.toContain(ALIAS);
    expect(merged({}, 'antigravity')).not.toContain(ALIAS);
    expect(merged({}, 'codex')).toBe(merged({ hooksPackage: undefined }, 'codex'));
  });

  test('set: every hook command of Claude, Codex and Antigravity runs from the alias', () => {
    const { settings } = syncSettings({
      config: `export default { agent: { hooksPackage: '${ALIAS}' } };\n`,
    });

    for (const command of commandsOf(settings)) {
      expect(command).not.toMatch(/node_modules\/@venizia\/vulcan(?![\w@-])/);
    }

    expect(JSON.stringify(settings)).toContain(`node_modules/${ALIAS}/base/hooks/guard-git.ts`);

    for (const kind of ['codex', 'antigravity'] as const) {
      const text = merged({ hooksPackage: ALIAS }, kind);

      expect(text).toContain(`node_modules/${ALIAS}/base/hooks/`);
      expect(text).not.toMatch(/node_modules\/@venizia\/vulcan(?![\w@-])/);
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

    const pinned = copy(`export default { agent: { hooksPackage: '${ALIAS}' } };\n`);

    expect(copy('export default {};\n')).toBe(template);
    expect(pinned).toContain(`node_modules/${ALIAS}`);
    expect(pinned).not.toMatch(/node_modules\/@venizia\/vulcan(?![\w@-])/);
  });

  test('another package name is refused by the config', () => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts': "export default { agent: { hooksPackage: 'left-pad' } };\n",
        'AGENTS.md': '# x\n',
      },
    });

    expect(runCli({ args: ['project', 'sync'], cwd: root }).code).not.toBe(0);
  });

  test('the pinned copy missing: a git call is denied and the message names the alias; a call without git passes', () => {
    const { root, settings } = syncSettings({
      config: `export default { agent: { hooksPackage: '${ALIAS}' } };\n`,
    });
    const guard = commandsOf(settings).find((command) => command.includes('guard-git.ts'));

    if (guard === undefined) {
      throw new Error('no guard-git hook in the settings');
    }

    const run = (command: string) =>
      Bun.spawnSync({
        cmd: ['bash', '-c', guard],
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        cwd: root,
        stdin: new TextEncoder().encode(
          JSON.stringify(wire({ toolName: 'Bash', toolInput: { command } })),
        ),
        stdout: 'pipe',
        stderr: 'pipe',
      });
    const git = run('git status');
    const plain = run('ls');

    expect(git.exitCode).toBe(2);
    expect(git.stderr.toString()).toContain(`node_modules/${ALIAS}`);
    expect(plain.exitCode).toBe(0);
  });
});
