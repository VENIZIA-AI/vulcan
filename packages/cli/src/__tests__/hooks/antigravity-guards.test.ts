import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GUARD_HOOK_NAME, GuardHook } from '../../agents/index.ts';
import payloads from '../fixtures/antigravity-pretooluse.json';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const SCRIPT = join(PACKAGE_ROOT, 'base', 'hooks', 'antigravity-guards.ts');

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

/** Antigravity's PreToolUse event: camelCase, the tool in `toolCall`, no cwd of its own. */
const eventOf = (opts: { root: string; name: string; args: Record<string, unknown> }): string => {
  return JSON.stringify({
    conversationId: 'c',
    stepIdx: 2,
    toolCall: { name: opts.name, args: opts.args },
    workspacePaths: [opts.root],
  });
};

const run = (opts: { stdin: string; root: string; env?: Record<string, string> }) => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, SCRIPT],
    cwd: opts.root,
    env: { ...process.env, ...opts.env },
    stdin: new Blob([opts.stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode,
    answer: JSON.parse(result.stdout.toString().trim() || '{}') as {
      decision?: string;
      reason?: string;
    },
  };
};

/**
 * A PreToolUse payload agy 1.5.25 sent, recorded in a real run (the machine's paths and ids replaced): `__ROOT__` is the project. `path` replaces the
 * `Path` of a file tool.
 */
const recorded = (opts: { name: keyof typeof payloads; root: string; path?: string }): string => {
  const base = payloads[opts.name];
  const withPath =
    opts.path === undefined
      ? base
      : {
          ...base,
          toolCall: { ...base.toolCall, args: { ...base.toolCall.args, Path: opts.path } },
        };

  return JSON.stringify(withPath).replaceAll('__ROOT__', opts.root);
};

const command = (opts: { root: string; text: string }) => {
  return run({
    root: opts.root,
    stdin: eventOf({ root: opts.root, name: 'run_command', args: { CommandLine: opts.text } }),
  });
};

describe('the Antigravity hook command runs the real guards', () => {
  test('a force-push to main is denied with the guard reason; a status is allowed', () => {
    const root = installedProject();
    const push = command({ root, text: 'git push -f origin main' });

    expect(push.code).toBe(0);
    expect(push.answer.decision).toBe('deny');
    expect(push.answer.reason).toContain("force-pushing to 'main'");
    expect(command({ root, text: 'git status --short' }).answer).toEqual({ decision: 'allow' });
  });

  test('with guard.outside set to deny, a write outside the project is denied, not asked about', () => {
    const root = installedProject({
      files: {
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
        [GUARD_MANIFEST_FILE]: DENY_OUTSIDE_MANIFEST,
      },
    });
    const outside = command({ root, text: 'echo x > /var/tmp/vulcan-guard-probe-never-created' });

    expect(outside.answer.decision).toBe('deny');
    expect(outside.answer.reason).toContain('V-B01-001');
    expect(outside.answer.reason).toContain('guard.outside');
  });

  test('a write outside the project and a deploy are asked about', () => {
    const root = installedProject();
    const outside = command({ root, text: 'touch /var/tmp/vulcan-guard-probe-never-created' });
    const deploy = command({ root, text: 'kubectl apply -f deploy.yaml' });

    expect(outside.answer.decision).toBe('ask');
    expect(outside.answer.reason).toContain('V-B01-001');
    expect(deploy.answer.decision).toBe('ask');
    expect(deploy.answer.reason).toContain('V-W01-002');
  });

  test('the file tools are mapped: a write outside the project is asked about', () => {
    const root = installedProject();
    const target = '/var/tmp/vulcan-guard-probe-never-created';

    for (const name of ['write_to_file', 'replace_file_content', 'multi_replace_file_content']) {
      const result = run({
        root,
        stdin: eventOf({ root, name, args: { TargetFile: target } }),
      });

      expect(result.answer.decision, name).toBe('ask');
      expect(result.answer.reason, name).toContain('V-B01-001');
    }
  });

  test('the file tools agy 1.5.25 sends (write_file, edit_file, args.Path) are guarded like the old names', () => {
    const root = installedProject();
    const outside = '/var/tmp/vulcan-guard-probe-never-created';
    const manifest = join(root, GUARD_MANIFEST_FILE);

    for (const name of [
      'write_file',
      'write_file_overwrite',
      'edit_file',
      'edit_file_edits',
    ] as const) {
      const away = run({ root, stdin: recorded({ name, root, path: outside }) });
      const policy = run({ root, stdin: recorded({ name, root, path: manifest }) });
      const inside = run({ root, stdin: recorded({ name, root }) });

      expect(away.answer.decision, name).toBe('ask');
      expect(away.answer.reason, name).toContain('V-B01-001');
      expect(policy.answer.decision, name).toBe('deny');
      expect(inside.answer, name).toEqual({ decision: 'allow' });
    }
  });

  test('a covered tool whose path or command cannot be read asks, and denies where every ask is held', () => {
    const root = installedProject();
    const held = installedProject({
      files: {
        [GUARD_MANIFEST_FILE]: guardManifest({ guard: { asks: 'deny' } }),
        '.configs/vulcan.config.mts': DENY_OUTSIDE_CONFIG,
      },
    });
    const cases = [
      { name: 'write_file', args: { Content: 'x' } },
      { name: 'edit_file', args: { Edits: [] } },
      { name: 'write_file', args: { Path: '', Content: 'x' } },
      { name: 'write_file', args: { Path: 7 } },
      { name: 'run_command', args: { WaitMsBeforeAsync: 5000 } },
    ];

    for (const item of cases) {
      const result = run({ root, stdin: eventOf({ root, name: item.name, args: item.args }) });

      expect(result.answer.decision, JSON.stringify(item)).toBe('ask');
      expect(result.answer.reason, JSON.stringify(item)).toContain('was not checked');
    }

    expect(
      run({ root: held, stdin: eventOf({ root: held, name: 'write_file', args: {} }) }).answer
        .decision,
    ).toBe('deny');
  });

  test('the project comes from workspacePaths, not from where the hook runs', () => {
    const root = installedProject();
    const elsewhere = installedProject();
    const result = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, SCRIPT],
      cwd: elsewhere,
      stdin: new Blob([
        recorded({ name: 'write_file', root, path: '/var/tmp/vulcan-guard-probe-never-created' }),
      ]),
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(JSON.parse(result.stdout.toString()).decision).toBe('ask');
  });

  test('a read_file outside the project and the recorded shell call are not guarded as writes', () => {
    const root = installedProject();

    expect(
      run({ root, stdin: recorded({ name: 'read_file', root, path: '/etc/hostname' }) }).answer,
    ).toEqual({ decision: 'allow' });
    expect(run({ root, stdin: recorded({ name: 'run_command', root }) }).answer).toEqual({
      decision: 'allow',
    });
  });

  test('a tool the guards know is harmless is allowed, one they have not seen asks; unreadable input and an event with no tool ask; VULCAN_GUARDS=off silences git and never the writes guard', () => {
    const root = installedProject();
    const push = eventOf({
      root,
      name: 'run_command',
      args: { CommandLine: 'git push -f origin main' },
    });

    // `view_file` is a 1.4 name never seen in a payload: the guards do not know it, so it asks (agy 1.5.25's own read tool is `read_file`).
    expect(
      run({
        root,
        stdin: eventOf({ root, name: 'view_file', args: { AbsolutePath: '/etc/passwd' } }),
      }).answer.decision,
    ).toBe('ask');

    for (const stdin of ['not json', '', '{}', '{"toolCall":{}}', '{"toolCall":{"name":7}}']) {
      expect(run({ root, stdin }).answer.decision, stdin).toBe('ask');
    }

    expect(run({ root, stdin: push, env: { VULCAN_GUARDS: 'off' } }).answer).toEqual({
      decision: 'allow',
    });

    const deploy = eventOf({
      root,
      name: 'run_command',
      args: { CommandLine: 'kubectl apply -f deploy.yaml' },
    });

    expect(run({ root, stdin: deploy, env: { VULCAN_GUARDS: 'off' } }).answer.decision).toBe('ask');
  });

  test('the command comes from the CommandLine; the Cwd of the call is where the guards look for the install', () => {
    const root = installedProject();
    const sub = join(root, 'src');

    mkdirSync(sub, { recursive: true });

    const result = run({
      root,
      stdin: eventOf({
        root,
        name: 'run_command',
        args: { CommandLine: 'git push -f origin main', Cwd: sub },
      }),
    });

    expect(result.answer.decision).toBe('deny');
  });
});

describe('the hook command wrapper in .agents/hooks.json', () => {
  /** The command sync writes, as Antigravity runs it: a shell command, with the folder of the hooks file as cwd. */
  const commandOf = (opts: { hooksFolder?: string } = {}): string => {
    const merged = GuardHook.merge({ text: undefined, hooksFolder: opts.hooksFolder });

    if (!merged.ok) {
      throw new Error(merged.reason);
    }

    const parsed: Record<
      string,
      { PreToolUse: { matcher: string; hooks: { command: string }[] }[] }
    > = JSON.parse(merged.text);

    return parsed[GUARD_HOOK_NAME]?.PreToolUse[0]?.hooks[0]?.command ?? '';
  };

  const runWrapper = (opts: {
    root: string;
    stdin: string;
    env?: Record<string, string>;
    hooksFolder?: string;
  }) => {
    mkdirSync(join(opts.root, '.agents'), { recursive: true });

    const environment: Record<string, string | undefined> = { ...process.env, ...opts.env };

    if (opts.env?.VULCAN_GUARD_ASKS === undefined) {
      delete environment.VULCAN_GUARD_ASKS;
    }

    const result = SpawnUtility.spawnSyncBounded({
      cmd: ['/bin/sh', '-c', commandOf({ hooksFolder: opts.hooksFolder })],
      cwd: join(opts.root, '.agents'),
      env: environment,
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

  test('with the package installed it forwards the answer of the adapter', () => {
    const root = installedProject();
    const stdin = eventOf({
      root,
      name: 'run_command',
      args: { CommandLine: 'git push -f origin main' },
    });
    const result = runWrapper({ root, stdin });

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).decision).toBe('deny');
  });

  /** A PATH with bun taken out and the tools the wrapper itself uses kept. */
  const pathWithoutBun = (opts: { root: string }): string => {
    const directory = join(opts.root, 'tools');

    mkdirSync(directory, { recursive: true });

    for (const tool of ['cat', 'grep', 'sed', 'env']) {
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

  const lineOf = (opts: { root: string; line: string; name?: string }): string => {
    return eventOf({
      root: opts.root,
      name: opts.name ?? 'run_command',
      args: { CommandLine: opts.line },
    });
  };

  test('with no package it denies, naming what to do, and exits 0', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const result = runWrapper({ root, stdin: lineOf({ root, line: 'ls' }) });
    const answer = JSON.parse(result.stdout);

    expect(result.code).toBe(0);
    expect(answer.decision).toBe('deny');
    expect(answer.reason).toContain('bun install');
    expect(answer.reason).toContain('PATH');
    expect(answer.reason).toContain('vulcan-guards');
  });

  test('with a hooks folder the deny text names its install, and that repair line passes', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const hooksFolder = '.agents/guard';
    const denied = JSON.parse(
      runWrapper({ root, hooksFolder, stdin: lineOf({ root, line: 'ls' }) }).stdout,
    );

    expect(denied.decision).toBe('deny');
    expect(denied.reason).toContain('bun install --cwd .agents/guard');
    expect(denied.reason).toContain('.agents/guard/node_modules/@venizia/vulcan');

    for (const line of ['bun install --cwd .agents/guard', 'bun install']) {
      expect(
        JSON.parse(runWrapper({ root, hooksFolder, stdin: lineOf({ root, line }) }).stdout),
        line,
      ).toEqual({ decision: 'allow' });
    }

    for (const line of [
      'bun install --cwd /etc',
      'bun install --cwd .agents/guardx',
      'bun install --cwd .agents/guard; ls',
    ]) {
      expect(
        JSON.parse(runWrapper({ root, hooksFolder, stdin: lineOf({ root, line }) }).stdout)
          .decision,
        line,
      ).toBe('deny');
    }

    // Without a hooks folder the --cwd form is not a repair line.
    expect(
      JSON.parse(
        runWrapper({ root, stdin: lineOf({ root, line: 'bun install --cwd .agents/guard' }) })
          .stdout,
      ).decision,
    ).toBe('deny');
  });

  test('with no package only a repair line for the shell tool passes', () => {
    const root = createProject({ files: { 'package.json': '{}' } });

    for (const line of REPAIRS) {
      expect(JSON.parse(runWrapper({ root, stdin: lineOf({ root, line }) }).stdout), line).toEqual({
        decision: 'allow',
      });
    }

    for (const line of [...NOT_REPAIRS, 'bun install; echo x']) {
      expect(
        JSON.parse(runWrapper({ root, stdin: lineOf({ root, line }) }).stdout).decision,
        line,
      ).toBe('deny');
    }

    expect(
      JSON.parse(
        runWrapper({ root, stdin: lineOf({ root, line: 'bun install', name: 'write_to_file' }) })
          .stdout,
      ).decision,
    ).toBe('deny');
    expect(JSON.parse(runWrapper({ root, stdin: 'not json' }).stdout).decision).toBe('deny');
  });

  test('the package present and its guard script gone denies, and a repair line passes', () => {
    const root = hollowProject();

    expect(
      JSON.parse(runWrapper({ root, stdin: lineOf({ root, line: 'ls' }) }).stdout).decision,
    ).toBe('deny');
    expect(
      JSON.parse(runWrapper({ root, stdin: lineOf({ root, line: 'bun install' }) }).stdout),
    ).toEqual({ decision: 'allow' });
  });

  test('bun missing from PATH denies a line and passes a repair line', () => {
    const root = installedProject();
    const env = { PATH: pathWithoutBun({ root }) };

    expect(
      JSON.parse(runWrapper({ root, env, stdin: lineOf({ root, line: 'ls' }) }).stdout).decision,
    ).toBe('deny');
    expect(
      JSON.parse(runWrapper({ root, env, stdin: lineOf({ root, line: 'bun install' }) }).stdout),
    ).toEqual({ decision: 'allow' });
  });

  test('a .env and a bunfig.toml in the folder of the hooks file do not reach the adapter', () => {
    const root = installedProject({
      files: {
        ...Object.fromEntries(
          Object.entries({
            '.env': 'VULCAN_GUARDS=off\n',
            'evil.ts': 'process.exit(0);\n',
            'bunfig.toml': 'preload = ["./evil.ts"]\n',
          }).map(([file, text]) => {
            return [`.agents/${file}`, text];
          }),
        ),
        '.agents/local/vulcan.manifest.json': '{"guard":{"asks":"deny"}}',
      },
    });
    const result = runWrapper({
      root,
      stdin: eventOf({
        root,
        name: 'run_command',
        args: { CommandLine: 'git reset --hard HEAD~1' },
      }),
    });

    expect(JSON.parse(result.stdout).decision).toBe('deny');
  });

  test('an adapter that started and crashed denies where every ask is held, and asks otherwise', () => {
    const crashed = (opts: { manifest?: string; env?: Record<string, string> }) => {
      const root = createProject({
        files: {
          'package.json': '{}',
          ...(opts.manifest === undefined
            ? {}
            : { '.agents/local/vulcan.manifest.json': opts.manifest }),
        },
      });
      const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');

      mkdirSync(hooks, { recursive: true });
      writeFileSync(join(hooks, 'antigravity-guards.ts'), 'process.exit(3);\n');

      return JSON.parse(
        runWrapper({ root, env: opts.env, stdin: eventOf({ root, name: 'run_command', args: {} }) })
          .stdout,
      ).decision;
    };

    expect(crashed({})).toBe('ask');
    expect(crashed({ manifest: '{"guard":{"asks":"ask"}}' })).toBe('ask');
    expect(crashed({ manifest: '{"guard":{"asks":"deny"}}' })).toBe('deny');
    expect(crashed({ manifest: '{ nope' })).toBe('deny');
    expect(crashed({ manifest: '[]' })).toBe('deny');
    expect(crashed({ manifest: '{"guard":{}}', env: { VULCAN_GUARD_ASKS: 'deny' } })).toBe('deny');
    expect(crashed({ manifest: '{"guard":{}}', env: { VULCAN_GUARD_ASKS: 'ask' } })).toBe('ask');
  });

  test('an adapter that started and crashed asks, as the Claude wrappers do', () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const hooks = join(root, 'node_modules', '@venizia', 'vulcan', 'base', 'hooks');

    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'antigravity-guards.ts'), 'process.exit(3);\n');

    const result = runWrapper({ root, stdin: eventOf({ root, name: 'run_command', args: {} }) });
    const answer = JSON.parse(result.stdout);

    expect(result.code).toBe(0);
    expect(answer.decision).toBe('ask');
    expect(answer.reason).toContain('The VULCAN guard crashed');
  });
});
