import { afterAll, describe, expect, test } from 'bun:test';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DoctorRunner } from '../../doctor/index.ts';
import { initRepo } from '../helpers/git-repo.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');

const READ_ONLY_PROJECT = {
  '.configs/vulcan.config.mts':
    "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
  'AGENTS.md': '# x\n',
};

const runSync = (opts: { root: string }) => {
  return runCli({ args: ['project', 'sync'], cwd: opts.root });
};

const readSettings = (opts: { root: string }) => {
  return JSON.parse(readFileSync(join(opts.root, '.claude', 'settings.json'), 'utf8'));
};

/** Two project hooks in Claude Code's own settings shape: what the removed `hooks` key wrote for them. */
const HOOKS_SETTING = JSON.stringify({
  Stop: [{ hooks: [{ type: 'command', command: 'echo bye' }] }],
  PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo edit' }] }],
});

describe('CLAUDE.md', () => {
  test('absent: created as the @AGENTS.md import file', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    expect(runSync({ root }).code).toBe(0);
    expect(lstatSync(join(root, 'CLAUDE.md')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');
  });

  test('a symlink to some other file is read as that file: not the import line, so left alone', () => {
    const root = createProject({ files: { ...READ_ONLY_PROJECT, 'README.md': 'hi\n' } });

    symlinkSync('README.md', join(root, 'CLAUDE.md'));
    expect(runSync({ root }).stderr).toContain('skipped');
    expect(lstatSync(join(root, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toBe('hi\n');
  });

  test('a hand-written CLAUDE.md is never touched', () => {
    const root = createProject({ files: { ...READ_ONLY_PROJECT, 'CLAUDE.md': '# mine\n' } });

    expect(runSync({ root }).stderr).toContain('skipped');
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe('# mine\n');
  });

  test('a CLAUDE.md written by bun init is a hand-written file: kept', () => {
    const template =
      '\nDefault to using Bun instead of Node.js.\n\n- Use `bun <file>` instead of `node <file>` or `ts-node <file>`\n';
    const root = createProject({ files: { ...READ_ONLY_PROJECT, 'CLAUDE.md': template } });

    expect(runSync({ root }).stderr).toContain('skipped');
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe(template);
  });
});

describe('.claude/settings.json', () => {
  test('shipped hooks and the read-only deny list merge in; personal keys survive', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.claude/settings.json': '{ "model": "opus", "permissions": { "allow": ["Bash(ls)"] } }',
      },
    });

    runSync({ root });
    const settings = readSettings({ root });

    expect(settings.model).toBe('opus');
    expect(settings.permissions.allow[0]).toBe('Bash(ls)');
    expect(settings.permissions.allow).toContain('Bash(rg:*)');
    expect(settings.permissions.deny).toContain('Bash(git commit:*)');
    expect(settings.hooks.SessionStart).toBeDefined();
    expect(settings.hooks.PreToolUse).toBeDefined();
  });

  test('the read-only slot denies the whole git write surface, each verb with and without arguments', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });
    const deny: string[] = readSettings({ root }).permissions.deny;
    const verbs = [
      'add',
      'rm',
      'mv',
      'restore',
      'commit',
      'push',
      'pull',
      'merge',
      'rebase',
      'reset',
      'revert',
      'cherry-pick',
      'checkout',
      'switch',
      'branch',
      'tag',
      'stash',
      'clean',
      'apply',
      'am',
      'worktree',
      'remote',
      'config',
      'submodule',
      'update-ref',
      'filter-branch',
      'gc',
      'init',
      'clone',
      'notes',
    ];

    for (const verb of verbs) {
      expect(deny).toContain(`Bash(git ${verb}:*)`);
    }

    // The bare form too, for the verbs a person types alone.
    for (const verb of [
      'add',
      'commit',
      'push',
      'pull',
      'merge',
      'rebase',
      'reset',
      'checkout',
      'branch',
      'stash',
    ]) {
      expect(deny).toContain(`Bash(git ${verb})`);
    }
  });

  test('on-user-word adds no git deny, only the companion denies of the allowed tools', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n",
      },
    });

    runSync({ root });
    const deny: string[] = readSettings({ root }).permissions.deny;

    expect(deny).toContain('Bash(rg *--pre*)');
    expect(
      deny.filter((rule) => {
        return /git (commit|push|add|checkout|reset)/.test(rule);
      }),
    ).toEqual([]);
  });

  test('claude.settings hooks are appended after the shipped ones', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.configs/vulcan.config.mts': `export default { agent: { rules: { 'V-W02-001': 'read-only' }, claude: { settings: { hooks: ${HOOKS_SETTING} } } } };\n`,
      },
    });

    runSync({ root });
    const settings = readSettings({ root });

    expect(settings.hooks.Stop.at(-1).hooks[0].command).toBe('echo bye');
    // The one guard entry ships; the config's hook comes after it.
    expect(settings.hooks.PreToolUse).toHaveLength(2);
    expect(settings.hooks.PreToolUse[1].matcher).toBe('Edit');
  });

  test('switching V-W02-001 back to on-user-word removes the deny list sync added', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } } };\n",
    );
    expect(runSync({ root }).stderr).toContain('replaced');

    const deny: string[] = readSettings({ root }).permissions.deny;

    // The git denies of the slot go; the companion denies of the shipped allow list stay.
    expect(deny).not.toContain('Bash(git commit:*)');
    expect(deny).toContain('Bash(rg *--pre*)');
  });

  test('a hook removed from claude.settings is removed from the settings', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.configs/vulcan.config.mts': `export default { agent: { rules: { 'V-W02-001': 'read-only' }, claude: { settings: { hooks: ${HOOKS_SETTING} } } } };\n`,
      },
    });

    runSync({ root });
    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
    );
    runSync({ root });
    expect(JSON.stringify(readSettings({ root }).hooks)).not.toContain('echo bye');
    expect(readSettings({ root }).hooks.Stop).toBeUndefined();
  });

  test('claude.settings from the config are shared, removable, and never touch personal keys', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.claude/settings.json': '{ "model": "opus", "permissions": { "allow": ["Bash(ls)"] } }',
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'read-only' }, claude: { settings: { env: { CI: '1' }, permissions: { allow: ['Bash(make test)'] } } } } };\n",
      },
    });

    runSync({ root });
    const shared = readSettings({ root });

    expect(shared.env).toEqual({ CI: '1' });
    expect(shared.permissions.allow.slice(0, 1)).toEqual(['Bash(ls)']);
    expect(shared.permissions.allow).toContain('Bash(make test)');
    expect(shared.permissions.allow).toContain('Bash(rg:*)');

    writeFileSync(
      join(root, '.configs/vulcan.config.mts'),
      "export default { agent: { rules: { 'V-W02-001': 'read-only' } } };\n",
    );
    runSync({ root });
    const after = readSettings({ root });

    expect(after.env).toBeUndefined();
    expect(after.permissions.allow).not.toContain('Bash(make test)');
    expect(after.permissions.allow).toContain('Bash(rg:*)');
    expect(after.permissions.allow[0]).toBe('Bash(ls)');
    expect(after.model).toBe('opus');
  });

  test('a settings file whose keys start with the shipped ones is current after one sync, and doctor agrees', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.claude/settings.json':
          '{ "$schema": "https://json.schemastore.org/claude-code-settings.json", "model": "opus" }',
      },
    });

    runSync({ root });
    const second = runSync({ root });

    expect(second.stderr).toContain('unchanged .claude/settings.json');
    expect(Object.keys(readSettings({ root }))[0]).toBe('$schema');
    expect(runCli({ args: ['project', 'doctor'], cwd: root }).stderr).not.toContain(
      '.claude/settings.json',
    );
  });

  // What an older VULCAN shipped, recorded by its sync; a developer then hand-edited the entry.
  const OLD_GUARD =
    'bun "${CLAUDE_PROJECT_DIR}"/node_modules/@venizia/vulcan/base/hooks/guard-writes.ts';

  const guardCommandsOf = (opts: { root: string }): string[] => {
    return Object.values(
      readSettings(opts).hooks as Record<string, { hooks: { command: string }[] }[]>,
    )
      .flatMap((entries) => {
        return entries.flatMap((entry) => {
          return entry.hooks.map((hook) => {
            return hook.command;
          });
        });
      })
      .filter((command) => {
        return command.includes('base/hooks/guard.ts');
      });
  };

  test('an upgrade takes back a hand-edited shipped hook by its command; other hooks in its entry stay', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });

    const [shipped] = guardCommandsOf({ root });
    const managedPath = join(root, '.claude', 'vulcan-managed.json');
    const settingsPath = join(root, '.claude', 'settings.json');

    for (const path of [managedPath, settingsPath]) {
      writeFileSync(
        path,
        readFileSync(path, 'utf8').replace(JSON.stringify(shipped), JSON.stringify(OLD_GUARD)),
      );
    }

    const settings = readSettings({ root });
    const [entry] = settings.hooks.PreToolUse;

    entry.hooks[0].timeout = 30;
    entry.hooks.push({ type: 'command', command: 'echo mine' });
    writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

    runSync({ root });

    expect(guardCommandsOf({ root })).toEqual([shipped]);
    expect(JSON.stringify(readSettings({ root }).hooks.PreToolUse)).toContain('echo mine');
  });

  test('a shipped hook with a hand-added timeout is not registered twice', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });

    const settings = readSettings({ root });

    settings.hooks.PreToolUse[0].hooks[0].timeout = 30;
    writeFileSync(join(root, '.claude', 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`);
    runSync({ root });

    expect(guardCommandsOf({ root })).toHaveLength(1);
  });

  test('invalid JSON is left alone, reported, and fails the sync', () => {
    const root = createProject({
      files: { ...READ_ONLY_PROJECT, '.claude/settings.json': '{ nope' },
    });
    const result = runSync({ root });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not valid JSON');
    expect(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')).toBe('{ nope');
  });
});

describe('skills', () => {
  test('shipped and project skills are linked into .claude/skills', () => {
    const root = createProject({
      files: { ...READ_ONLY_PROJECT, '.agents/skills/mine/SKILL.md': '---\nname: mine\n---\n' },
    });

    runSync({ root });
    expect(readlinkSync(join(root, '.claude', 'skills', 'vulz-research'))).toContain(
      'base/skills/vulz-research',
    );
    expect(existsSync(join(root, '.claude', 'skills', 'mine', 'SKILL.md'))).toBe(true);
  });

  test('a project skill named like a shipped one: no crash, the shipped one wins, the clash is reported, sync stays idempotent', () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.agents/skills/vulz-docs/SKILL.md': '---\nname: vulz-docs\n---\n',
      },
    });
    const first = runSync({ root });

    expect(first.code).toBe(0);
    expect(first.stderr).not.toContain('    at ');
    expect(first.stderr).toContain('shadows a shipped skill');
    expect(readlinkSync(join(root, '.claude', 'skills', 'vulz-docs'))).toContain(
      'base/skills/vulz-docs',
    );
    const second = runSync({ root });

    expect(second.stderr).not.toContain('replaced');
    expect(readlinkSync(join(root, '.claude', 'skills', 'vulz-docs'))).toContain(
      'base/skills/vulz-docs',
    );
  });

  test('a shipped skill links through node_modules/@venizia/vulcan, never the store path behind it', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });
    const installed = join(root, 'node_modules', '@venizia', 'vulcan');

    // bun's isolated install: node_modules/@venizia/vulcan is a link into a hashed store directory,
    // which every upgrade replaces - a skill linked there dies with it.
    mkdirSync(dirname(installed), { recursive: true });
    symlinkSync(PACKAGE_ROOT, installed);
    runSync({ root });

    expect(readlinkSync(join(root, '.claude', 'skills', 'vulz-research'))).toBe(
      join(installed, 'base', 'skills', 'vulz-research'),
    );
  });

  test('a dead link to a path that is gone is replaced by the stable one', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });
    const installed = join(root, 'node_modules', '@venizia', 'vulcan');
    const link = join(root, '.claude', 'skills', 'vulz-research');

    mkdirSync(dirname(installed), { recursive: true });
    symlinkSync(PACKAGE_ROOT, installed);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(
      join(root, 'node_modules', '.bun', 'gone', 'base', 'skills', 'vulz-research'),
      link,
    );

    expect(runSync({ root }).stderr).toContain('replaced');
    expect(readlinkSync(link)).toBe(join(installed, 'base', 'skills', 'vulz-research'));
    expect(existsSync(join(link, 'SKILL.md'))).toBe(true);
  });

  test('a .claude/skills that is a symlink is never written through - links stay inside the project', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });
    const elsewhere = createProject({ files: {} });

    mkdirSync(join(root, '.claude'), { recursive: true });
    symlinkSync(elsewhere, join(root, '.claude', 'skills'));

    const result = runSync({ root });

    expect(result.stderr).toContain('.claude/skills (a symlink - left untouched)');
    expect(existsSync(join(elsewhere, 'vulz-research'))).toBe(false);
  });

  test('a shipped skill this version no longer has: doctor flags its dead link, plain sync takes it back', async () => {
    const root = createProject({ files: READ_ONLY_PROJECT });
    const installed = join(root, 'node_modules', '@venizia', 'vulcan');
    const link = join(root, '.claude', 'skills', 'gone-skill');

    mkdirSync(dirname(installed), { recursive: true });
    symlinkSync(PACKAGE_ROOT, installed);
    runSync({ root });
    // What a newer VULCAN linked before the project went back to this one.
    symlinkSync(join(installed, 'base', 'skills', 'gone-skill'), link);

    const result2 = await DoctorRunner.runChecks({ root });
    const flagged = result2.map((violation) => {
      return violation.file;
    });

    expect(flagged).toContain('.claude/skills/gone-skill');

    const result = runSync({ root });

    expect(result.stderr).toContain('removed   .claude/skills/gone-skill');
    expect(lstatSync(dirname(link)).isDirectory()).toBe(true);
    expect(() => {
      return lstatSync(link);
    }).toThrow();
  });

  test('a skill the user writes reaches Claude, and when the user removes it sync takes its dead link back', () => {
    const root = createProject({
      files: { ...READ_ONLY_PROJECT, '.agents/skills/mine/SKILL.md': '---\nname: mine\n---\n' },
    });

    runSync({ root });
    expect(readlinkSync(join(root, '.claude', 'skills', 'mine'))).toBe(
      join(root, '.agents', 'skills', 'mine'),
    );

    rmSync(join(root, '.agents', 'skills', 'mine'), { recursive: true });

    const result = runSync({ root });

    expect(result.stderr).toContain('removed   .claude/skills/mine (a skill that is gone)');
    expect(() => {
      return lstatSync(join(root, '.claude', 'skills', 'mine'));
    }).toThrow();
    expect(lstatSync(join(root, '.claude', 'skills', 'vulz-research')).isSymbolicLink()).toBe(true);
  });

  test('a skill the user adds later is linked on the next sync', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });
    mkdirSync(join(root, '.agents', 'skills', 'later'), { recursive: true });
    writeFileSync(join(root, '.agents', 'skills', 'later', 'SKILL.md'), '---\nname: later\n---\n');

    expect(runSync({ root }).stderr).toContain('created   .claude/skills/later');
  });

  test('a real directory where a skill link belongs is left alone', () => {
    const root = createProject({
      files: { ...READ_ONLY_PROJECT, '.claude/skills/vulz-research/SKILL.md': 'mine' },
    });

    expect(runSync({ root }).stderr).toContain('skipped');
    expect(readFileSync(join(root, '.claude', 'skills', 'vulz-research', 'SKILL.md'), 'utf8')).toBe(
      'mine',
    );
  });
});

describe('idempotence and output', () => {
  test('a second run reports every action unchanged and writes nothing to stdout', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    // The first run keeps today's Claude default, the second finds the Claude files and stores the
    // choice once; from then on every action is unchanged.
    runSync({ root });
    runSync({ root });
    const third = runSync({ root });

    expect(third.code).toBe(0);
    expect(third.stderr).not.toContain('created');
    expect(third.stderr).not.toContain('replaced');
    expect(third.stdout).toBe('');
  });

  test('--dry-run changes nothing', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runCli({ args: ['project', 'sync', '--dry-run'], cwd: root });
    expect(existsSync(join(root, 'CLAUDE.md'))).toBe(false);
  });

  test('--dry-run says what it would do, in one column; a real run keeps its labels', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });
    const dryRun = runCli({ args: ['project', 'sync', '--dry-run'], cwd: root }).stderr;

    expect(dryRun).toContain('  would create  CLAUDE.md\n');
    expect(dryRun).not.toMatch(/^ {2}(?:created|replaced|removed) /m);

    // The widest label is 'would replace': every path starts in the same column after it.
    const dryRunLines = dryRun
      .trimEnd()
      .split('\n')
      .filter((entry) => {
        return entry.startsWith('  ');
      });

    for (const line of dryRunLines) {
      expect(line.slice(15, 17), line).toMatch(/^ \S$/);
    }

    expect(runSync({ root }).stderr).toContain('  created   CLAUDE.md\n');
  });

  test('no config: exit 1 with the lookup error, no stack trace', () => {
    const result = runSync({ root: createProject({ files: {} }) });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('no .configs/vulcan.config.mts found');
    expect(result.stderr).not.toContain('    at ');
  });
});

describe('SyncPlanner.plan with the resolved agents', () => {
  test('without claude no Claude file is planned, with claude the adapters come too', async () => {
    const { SyncPlanner } = await import('../../sync/index.ts');
    const { ConfigLoader } = await import('../../config/index.ts');
    const root = createProject({ files: READ_ONLY_PROJECT });
    const loaded = await ConfigLoader.load({ root });

    if (!loaded.ok) {
      throw new Error(loaded.error);
    }

    // A repository with no descriptor tracked: an app, which gets the local manifest only.
    initRepo({ cwd: root });

    const without = SyncPlanner.plan({ root, config: loaded.config, agents: ['omp'] });
    const withClaude = SyncPlanner.plan({ root, config: loaded.config, agents: ['claude', 'omp'] });

    expect(
      without.map((action) => {
        return action.path;
      }),
    ).toEqual([
      join(root, '.agents/skills/vulz-build'),
      join(root, '.agents/skills/vulz-docs'),
      join(root, '.agents/skills/vulz-fix'),
      join(root, '.agents/skills/vulz-plan'),
      join(root, '.agents/skills/vulz-report'),
      join(root, '.agents/skills/vulz-research'),
      join(root, '.agents/skills/vulz-retro'),
      join(root, '.agents/skills/vulz-review'),
      join(root, '.agents/skills/vulz-rules'),
      join(root, '.agents/skills/vulz-ship'),
      join(root, '.agents/skills/vulz-visualize'),
      join(root, '.mcp.json'),
      join(root, '.omp/hooks/pre/vulcan-guards.ts'),
      join(root, '.agents/local/vulcan.manifest.json'),
    ]);
    expect(
      without.some((action) => {
        return action.path === join(root, 'CLAUDE.md');
      }),
    ).toBe(false);
    expect(withClaude.length).toBeGreaterThan(without.length);
    expect(
      withClaude.some((action) => {
        return action.path === join(root, 'CLAUDE.md');
      }),
    ).toBe(true);
  });
});

describe('.mcp.json approval for Claude', () => {
  test('the atlas server of the project .mcp.json is enabled in the managed settings', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });

    expect(readSettings({ root }).enabledMcpjsonServers).toEqual(['atlas']);
  });

  test("the user's own approved servers stay, atlas joins them once", () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.claude/settings.json': JSON.stringify({ enabledMcpjsonServers: ['mine'] }),
      },
    });

    runSync({ root });
    runSync({ root });

    expect(readSettings({ root }).enabledMcpjsonServers).toEqual(['mine', 'atlas']);
  });

  test('a second run reports the settings unchanged', () => {
    const root = createProject({ files: READ_ONLY_PROJECT });

    runSync({ root });

    expect(runSync({ root }).stderr).toContain('unchanged .claude/settings.json');
  });

  test("taking Claude back removes atlas from the list and keeps the user's servers", () => {
    const root = createProject({
      files: {
        ...READ_ONLY_PROJECT,
        '.claude/settings.json': JSON.stringify({ enabledMcpjsonServers: ['mine'] }),
      },
    });

    runCli({ args: ['project', 'sync', '--agents', 'claude'], cwd: root });
    runCli({ args: ['agent', 'remove', 'claude'], cwd: root });

    expect(readSettings({ root }).enabledMcpjsonServers).toEqual(['mine']);
  });
});
