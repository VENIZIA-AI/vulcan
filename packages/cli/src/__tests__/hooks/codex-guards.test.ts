import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CodexHooks } from '../../agents/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const SCRIPT = join(PACKAGE_ROOT, 'base', 'hooks', 'codex-guards.ts');

const DENY_OUTSIDE_CONFIG =
  "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } }, guard: { outside: 'deny' } };\n";
/** What `vulcan project sync` renders from it: the hooks read this, not the config. */
const DENY_OUTSIDE_MANIFEST = guardManifest({ guard: { outside: 'deny' } });

/** A project with the package installed, so the real guard scripts run. */
const installedProject = (opts: { files?: Record<string, string> } = {}): string => {
  // The manifest `vulcan project sync` writes marks the project: the fixtures sit under this repository, which has its own.
  const root = createProject({
    files: { 'package.json': '{}', '.agents/local/vulcan.manifest.json': '{}', ...opts.files },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

/** Codex's PreToolUse event: snake_case, the shell is `Bash`, a patch is `apply_patch` with its text in `command`. */
const eventOf = (opts: { root: string; tool: string; command: string }): string => {
  return JSON.stringify(
    Object.fromEntries([
      ['session_id', 's'],
      ['cwd', opts.root],
      ['hook_event_name', 'PreToolUse'],
      ['tool_name', opts.tool],
      ['tool_input', { command: opts.command }],
    ]),
  );
};

const run = (opts: { root: string; stdin: string; env?: Record<string, string> }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, SCRIPT],
    cwd: opts.root,
    env: { ...process.env, ...opts.env },
    stdin: new Blob([opts.stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const text = result.stdout.toString().trim();

  return {
    code: result.exitCode,
    text,
    output: text === '' ? undefined : JSON.parse(text),
  };
};

const decisionOf = (output: unknown): string | undefined => {
  if (typeof output !== 'object' || output === null || !('hookSpecificOutput' in output)) {
    return undefined;
  }

  const specific = output.hookSpecificOutput;

  return typeof specific === 'object' &&
    specific !== null &&
    'permissionDecision' in specific &&
    typeof specific.permissionDecision === 'string'
    ? specific.permissionDecision
    : undefined;
};

describe('the Codex hook command runs the real guards', () => {
  test('a force-push to main is denied with the guard reason; a status prints nothing', () => {
    const root = installedProject();
    const push = run({
      root,
      stdin: eventOf({ root, tool: 'Bash', command: 'git push -f origin main' }),
    });

    expect(push.code).toBe(0);
    expect(decisionOf(push.output)).toBe('deny');
    expect(push.text).toContain("force-pushing to 'main'");
    expect(run({ root, stdin: eventOf({ root, tool: 'Bash', command: 'git status' }) }).text).toBe(
      '',
    );
  });

  test('a package run by name is denied with V-S01-002 (the git guard script runs the runner check too); bun run is not', () => {
    const root = installedProject();
    const bunx = run({
      root,
      stdin: eventOf({ root, tool: 'Bash', command: 'bunx ardor codemod' }),
    });

    expect(decisionOf(bunx.output)).toBe('deny');
    expect(bunx.text).toContain('V-S01-002');
    expect(bunx.text).toContain('bun node_modules/.bin/ardor');
    expect(
      run({ root, stdin: eventOf({ root, tool: 'Bash', command: 'bun run ardor' }) }).text,
    ).toBe('');
  });

  test('Codex cannot ask, so an ask is printed as a deny that says a human must confirm', () => {
    const root = installedProject();
    const deploy = run({
      root,
      stdin: eventOf({ root, tool: 'Bash', command: 'kubectl apply -f deploy.yaml' }),
    });

    expect(decisionOf(deploy.output)).toBe('deny');
    expect(deploy.text).toContain('V-W01-002');
    expect(deploy.text).toContain('Codex cannot ask about a tool call');
  });

  test('with guard.outside set to deny, a write outside the project is a real deny, not an ask turned into one', () => {
    const root = installedProject({
      files: {
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
        [GUARD_MANIFEST_FILE]: DENY_OUTSIDE_MANIFEST,
      },
    });
    const outside = run({
      root,
      stdin: eventOf({
        root,
        tool: 'Bash',
        command: 'echo x > /var/tmp/vulcan-guard-probe-never-created',
      }),
    });

    expect(decisionOf(outside.output)).toBe('deny');
    expect(outside.text).toContain('guard.outside');
    expect(outside.text).not.toContain('Codex cannot ask about a tool call');
  });

  test('an apply_patch is read file by file: a path outside the project is refused', () => {
    const root = installedProject();

    const patch = (lines: string[]): string => {
      return ['*** Begin Patch', ...lines, '*** End Patch'].join('\n');
    };

    const outside = run({
      root,
      stdin: eventOf({
        root,
        tool: 'apply_patch',
        command: patch(['*** Add File: /var/tmp/vulcan-guard-probe-never-created', '+x']),
      }),
    });
    const inside = run({
      root,
      stdin: eventOf({
        root,
        tool: 'apply_patch',
        command: patch(['*** Add File: docs/new.md', '+x']),
      }),
    });

    expect(decisionOf(outside.output)).toBe('deny');
    expect(outside.text).toContain('V-B01-001');
    expect(inside.text).toBe('');
  });

  test('another tool prints nothing; unreadable input and an event with no tool are denied; VULCAN_GUARDS=off silences git and never the writes guard', () => {
    const root = installedProject();
    const push = eventOf({ root, tool: 'Bash', command: 'git push -f origin main' });

    expect(run({ root, stdin: eventOf({ root, tool: 'WebSearch', command: 'x' }) }).text).toBe('');

    for (const stdin of ['not json', '', '{}', '{"tool_name":7}']) {
      expect(decisionOf(run({ root, stdin }).output), stdin).toBe('deny');
    }

    expect(run({ root, stdin: push, env: { VULCAN_GUARDS: 'off' } }).text).toBe('');

    const deploy = eventOf({ root, tool: 'Bash', command: 'kubectl apply -f deploy.yaml' });

    expect(decisionOf(run({ root, stdin: deploy, env: { VULCAN_GUARDS: 'off' } }).output)).toBe(
      'deny',
    );
  });
});

describe('the hook command wrapper in .codex/hooks.json', () => {
  /** The command sync writes, as Codex runs it: a shell command from the project, with no git above it. */
  const commandOf = (opts: { hooksFolder?: string } = {}): string => {
    const merged = CodexHooks.merge({ text: undefined, hooksFolder: opts.hooksFolder });

    if (!merged.ok) {
      throw new Error(merged.reason);
    }

    const file: { hooks: { PreToolUse: { hooks: { command: string }[] }[] } } = JSON.parse(
      merged.text,
    );

    return file.hooks.PreToolUse[0]?.hooks[0]?.command ?? '';
  };

  const runWrapper = (opts: {
    root: string;
    stdin: string;
    env?: Record<string, string>;
    hooksFolder?: string;
  }) => {
    const result = SpawnUtility.spawnSyncBounded({
      cmd: ['/bin/sh', '-c', commandOf({ hooksFolder: opts.hooksFolder })],
      cwd: opts.root,
      // No git repository above the project, so the project is the working directory.
      env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(opts.root), ...opts.env },
      stdin: new Blob([opts.stdin]),
      stdout: 'pipe',
      stderr: 'pipe',
    });

    return {
      code: result.exitCode,
      stdout: result.stdout.toString().trim(),
      stderr: result.stderr.toString(),
    };
  };

  test('a .env and a bunfig.toml in the project do not reach the adapter', () => {
    const root = installedProject({
      files: {
        ...{
          '.env': 'VULCAN_GUARDS=off\n',
          'evil.ts': 'process.exit(0);\n',
          'bunfig.toml': 'preload = ["./evil.ts"]\n',
        },
        [GUARD_MANIFEST_FILE]: guardManifest({ guard: { asks: 'deny' } }),
      },
    });
    const result = runWrapper({
      root,
      stdin: eventOf({ root, tool: 'Bash', command: 'git reset --hard HEAD~1' }),
    });

    expect(decisionOf(JSON.parse(result.stdout))).toBe('deny');
    expect(result.stdout).toContain('guard.asks');
  });

  test('with the package installed it forwards the answer of the adapter', () => {
    const root = installedProject();
    const result = runWrapper({
      root,
      stdin: eventOf({ root, tool: 'Bash', command: 'git push -f origin main' }),
    });

    expect(result.code).toBe(0);
    expect(decisionOf(JSON.parse(result.stdout))).toBe('deny');
  });

  /** A PATH with bun taken out and the tools the wrapper itself uses kept. */
  const pathWithoutBun = (opts: { root: string }): string => {
    const directory = join(opts.root, 'tools');

    mkdirSync(directory, { recursive: true });

    for (const tool of ['cat', 'grep', 'sed', 'env', 'git']) {
      const found = Bun.which(tool);

      if (found !== null) {
        symlinkSync(found, join(directory, tool));
      }
    }

    return directory;
  };

  /** The package folder is there and the guard script is not: a VULCAN that predates this adapter. */
  const hollowProject = (): string => {
    const root = createProject({ files: { 'package.json': '{}' } });

    mkdirSync(join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks'), {
      recursive: true,
    });

    return root;
  };

  const lineOf = (opts: { root: string; line: string; tool?: string }): string => {
    return eventOf({ root: opts.root, tool: opts.tool ?? 'Bash', command: opts.line });
  };

  test('with no package it denies, naming what to do, and exits 0', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const result = runWrapper({ root, stdin: lineOf({ root, line: 'ls' }) });

    expect(result.code).toBe(0);
    expect(decisionOf(JSON.parse(result.stdout))).toBe('deny');
    expect(result.stdout).toContain('bun install');
    expect(result.stdout).toContain('PATH');
    expect(result.stdout).toContain('codex-guards.ts');
  });

  test('with a hooks folder the deny text names its install, and that repair line passes', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const hooksFolder = '.agents/guard';
    const denied = runWrapper({ root, hooksFolder, stdin: lineOf({ root, line: 'ls' }) }).stdout;

    expect(decisionOf(JSON.parse(denied))).toBe('deny');
    expect(denied).toContain('bun install --cwd .agents/guard');

    for (const line of ['bun install --cwd .agents/guard', 'bun install']) {
      expect(runWrapper({ root, hooksFolder, stdin: lineOf({ root, line }) }).stdout, line).toBe(
        '',
      );
    }

    for (const line of [
      'bun install --cwd /etc',
      'bun install --cwd .agents/guardx',
      'bun install --cwd .agents/guard; ls',
    ]) {
      expect(
        decisionOf(
          JSON.parse(runWrapper({ root, hooksFolder, stdin: lineOf({ root, line }) }).stdout),
        ),
        line,
      ).toBe('deny');
    }

    expect(
      decisionOf(
        JSON.parse(
          runWrapper({ root, stdin: lineOf({ root, line: 'bun install --cwd .agents/guard' }) })
            .stdout,
        ),
      ),
    ).toBe('deny');
  });

  test('with no package only a repair line for the shell tool passes', () => {
    const root = createProject({ files: { 'package.json': '{}' } });

    for (const line of REPAIRS) {
      expect(runWrapper({ root, stdin: lineOf({ root, line }) }).stdout, line).toBe('');
    }

    for (const line of [...NOT_REPAIRS, 'bun install; echo x']) {
      expect(
        decisionOf(JSON.parse(runWrapper({ root, stdin: lineOf({ root, line }) }).stdout)),
        line,
      ).toBe('deny');
    }

    expect(
      decisionOf(
        JSON.parse(
          runWrapper({ root, stdin: lineOf({ root, line: 'bun install', tool: 'apply_patch' }) })
            .stdout,
        ),
      ),
    ).toBe('deny');
    expect(decisionOf(JSON.parse(runWrapper({ root, stdin: 'not json' }).stdout))).toBe('deny');
  });

  test('the package present and its guard script gone denies, and a repair line passes', () => {
    const root = hollowProject();

    expect(
      decisionOf(JSON.parse(runWrapper({ root, stdin: lineOf({ root, line: 'ls' }) }).stdout)),
    ).toBe('deny');
    expect(runWrapper({ root, stdin: lineOf({ root, line: 'bun install' }) }).stdout).toBe('');
  });

  test('bun missing from PATH denies a line and passes a repair line', () => {
    const root = installedProject();
    const env = { PATH: pathWithoutBun({ root }) };

    expect(
      decisionOf(JSON.parse(runWrapper({ root, env, stdin: lineOf({ root, line: 'ls' }) }).stdout)),
    ).toBe('deny');
    expect(runWrapper({ root, env, stdin: lineOf({ root, line: 'bun install' }) }).stdout).toBe('');
  });

  test('an adapter that started and crashed is a deny, because Codex cannot ask', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');

    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'codex-guards.ts'), 'process.exit(3);\n');

    const result = runWrapper({ root, stdin: eventOf({ root, tool: 'Bash', command: 'ls' }) });

    expect(result.code).toBe(0);
    expect(decisionOf(JSON.parse(result.stdout))).toBe('deny');
    expect(result.stdout).toContain('The VULCAN guard crashed');
  });
});
