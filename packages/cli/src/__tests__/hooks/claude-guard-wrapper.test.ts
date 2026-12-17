import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { GuardWrapper } from '../../agents/guard-wrapper.ts';
import { fileToolEvent, toolEvent } from '../helpers/hook-event.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

setDefaultTimeout(60_000);
afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const ALLOW = '{"decision":"allow"}';

/** A project with the manifest that marks it; `guard` is the body of a stub `guard.ts` (none: the real package). */
const project = (opts: { guard?: string | undefined; withoutGuard?: boolean } = {}): string => {
  const root = createProject({
    files: { 'package.json': '{}', '.agents/local/vulcan.manifest.json': '{}' },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });

  if (opts.guard === undefined && opts.withoutGuard !== true) {
    symlinkSync(PACKAGE_ROOT, installed);

    return root;
  }

  mkdirSync(join(installed, 'base', 'hooks'), { recursive: true });
  writeFileSync(join(installed, 'package.json'), '{"name":"@venizia/vulcan"}');

  if (opts.guard !== undefined) {
    writeFileSync(join(installed, 'base', 'hooks', 'guard.ts'), opts.guard);
    symlinkSync(join(PACKAGE_ROOT, 'src'), join(installed, 'src'));
  }

  return root;
};

const bash = (command: string): string => {
  return toolEvent({ tool: 'Bash', input: { command }, cwd: '/tmp' });
};

const write = (path: string): string => {
  return fileToolEvent({ tool: 'Write', path, cwd: '/tmp' });
};

const run = (opts: {
  root: string;
  stdin: string;
  shell?: string;
  command?: string;
  env?: Record<string, string | undefined>;
  withoutBun?: boolean;
}): { code: number | null; stdout: string; stderr: string } => {
  const environment: Record<string, string | undefined> = {
    ...process.env,
    CLAUDE_PROJECT_DIR: opts.root,
    VULCAN_GUARD_ASKS: undefined,
    ...opts.env,
  };

  if (opts.withoutBun === true) {
    const tools = join(createProject({ files: {} }), 'tools');

    mkdirSync(tools, { recursive: true });

    for (const tool of ['cat', 'grep', 'sed', 'tail', 'sleep', 'env', 'sh']) {
      const found = Bun.which(tool);

      if (found !== null) {
        symlinkSync(found, join(tools, tool));
      }
    }

    environment.PATH = tools;
  }

  const result = SpawnUtility.spawnSyncBounded({
    cmd: [opts.shell ?? '/bin/sh', '-c', opts.command ?? GuardWrapper.command({})],
    cwd: opts.root,
    env: environment,
    stdin: new Blob([opts.stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

describe.each(['/bin/sh', '/bin/bash'])('the Claude guard wrapper under %s', (shell) => {
  test('the real guard process: a force-push is denied, a status prints nothing, a write outside asks', () => {
    const root = project();
    const push = run({ root, shell, stdin: bash('git push -f origin main') });
    const status = run({ root, shell, stdin: bash('git status') });
    const outside = run({ root, shell, stdin: write('/var/tmp/vulcan-guard-probe-never-created') });

    expect(push.code).toBe(0);
    expect(push.stdout).toContain('"permissionDecision":"deny"');
    expect(status).toEqual({ code: 0, stdout: '', stderr: '' });
    expect(outside.stdout).toContain('"permissionDecision":"ask"');
  });

  test('with no CLAUDE_PROJECT_DIR the project is the working directory', () => {
    const root = project();
    const result = run({
      root,
      shell,
      stdin: bash('git push -f origin main'),
      env: { CLAUDE_PROJECT_DIR: undefined },
    });

    expect(result.stdout).toContain('"permissionDecision":"deny"');
  });

  const broken: [string, string][] = [
    ['exits 3', 'process.exit(3);\n'],
    ['prints something that is not an answer', "console.log('not an answer');\n"],
    ['prints invalid JSON that starts with a brace', "console.log('{bad');\n"],
    [
      'prints an answer and then a log line',
      `console.log('{"hookSpecificOutput":{"permissionDecision":"deny"}}');\nconsole.log('log');\n`,
    ],
    ['prints a JSON object of another shape', 'console.log(\'{"decision":"deny"}\');\n'],
    ['prints nothing (a zero-byte file)', ''],
    ['crashes', "throw new Error('boom');\n"],
  ];

  test.each(broken)(
    'a guard process that %s: every call, a write included, is denied bar a repair line',
    (_name, guard) => {
      const root = project({ guard });

      const stdins = [bash('ls'), write(join(root, 'a.txt')), bash('bun install; rm -rf x')];

      for (const stdin of stdins) {
        const result = run({ root, shell, stdin });

        expect(result.code, stdin).toBe(2);
        expect(result.stdout, stdin).toBe('');
        expect(result.stderr, stdin).toContain('VULCAN guards unavailable');
      }

      for (const command of REPAIRS) {
        expect(run({ root, shell, stdin: bash(command) }).code, command).toBe(0);
      }

      for (const command of NOT_REPAIRS) {
        expect(run({ root, shell, stdin: bash(command) }).code, command).toBe(2);
      }
    },
  );

  test('an allow of the guard process prints nothing; an answer of the process is printed as it is', () => {
    const allow = project({ guard: `console.log('${ALLOW}');\n` });
    const ask = project({
      guard: `console.log('{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"x"}}');\n`,
    });

    expect(run({ root: allow, shell, stdin: bash('ls') })).toEqual({
      code: 0,
      stdout: '',
      stderr: '',
    });
    expect(run({ root: ask, shell, stdin: bash('ls') }).stdout.trim()).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"x"}}',
    );
  });

  test('the guard process is started with the agent name', () => {
    const root = project({
      guard: `console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: process.argv[2] } }));\n`,
    });

    expect(run({ root, shell, stdin: bash('ls') }).stdout).toContain(
      '"permissionDecisionReason":"claude"',
    );
  });

  test('bun missing, the package missing or guard.ts missing from an installed package: every call is denied bar a repair line, and each says what to do', () => {
    const cases = [
      {
        root: createProject({ files: { 'package.json': '{}' } }),
        withoutBun: false,
        text: 'node_modules/@venizia/vulcan is missing',
      },
      {
        root: project({ withoutGuard: true }),
        withoutBun: false,
        text: 'guard.ts is not in this installed',
      },
      { root: project(), withoutBun: true, text: 'bun is not on PATH' },
    ];

    for (const { root, withoutBun, text } of cases) {
      const stdins = [bash('ls'), write(join(root, 'a.txt'))];

      for (const stdin of stdins) {
        const result = run({ root, shell, stdin, withoutBun });

        expect(result.code, text).toBe(2);
        expect(result.stderr, text).toContain(text);
      }

      for (const command of REPAIRS) {
        expect(run({ root, shell, stdin: bash(command), withoutBun }).code, command).toBe(0);
      }

      expect(run({ root, shell, stdin: bash('bun install; rm -rf x'), withoutBun }).code).toBe(2);
    }
  });
});

describe('the Claude guard wrapper on a system whose tools differ', () => {
  test('a wc that pads its count (BSD, macOS) changes nothing: the wrapper does not use wc', () => {
    const stubs = join(createProject({ files: {} }), 'stubs');

    mkdirSync(stubs, { recursive: true });
    writeFileSync(join(stubs, 'wc'), "#!/bin/sh\ncat >/dev/null\necho '       0'\n", {
      mode: 0o755,
    });

    const result = run({
      root: project(),
      stdin: bash('git push -f origin main'),
      env: { PATH: `${stubs}:${process.env.PATH ?? ''}` },
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"permissionDecision":"deny"');
    expect(GuardWrapper.command({})).not.toMatch(/\bwc\b/);
  });

  test.each([
    ['text after the closing brace', '{"hookSpecificOutput":{"permissionDecision":"allow"}}junk'],
    ['two lines', '{"hookSpecificOutput":{}}\n{"hookSpecificOutput":{}}'],
  ])('an answer with %s is not an answer: the call is denied', (_name, printed) => {
    const root = project({
      guard: `process.stdout.write(${JSON.stringify(printed)});\n`,
    });
    const result = run({ root, stdin: bash('ls') });

    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
  });
});

describe('the watchdog of the Claude guard wrapper', () => {
  /** The wrapper with a deadline of a second, and a `sleep` argument no other process has. */
  const quick = (): string => {
    const command = GuardWrapper.command({});

    expect(command).toContain('sleep 30 &');

    return command.replace('sleep 30 &', 'sleep 1.37 &');
  };

  const sleepers = (): string[] => {
    return Bun.spawnSync(['ps', '-eo', 'args='])
      .stdout.toString()
      .split('\n')
      .filter((line) => {
        return line.trim() === 'sleep 1.37';
      });
  };

  test('a guard process that outlives the deadline is killed and the call is denied, whatever it printed first', () => {
    const marker = join(createProject({ files: {} }), 'pid');
    const root = project({
      guard: `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, String(process.pid));\nprocess.stdout.write('{"hookSpecificOutput":{"permissionDecision":"deny"}}');\nawait new Promise(() => {});\n`,
    });
    const result = run({ root, stdin: bash('ls'), command: quick() });

    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('exit 137');
    expect(() => {
      return process.kill(Number(readFileSync(marker, 'utf8')), 0);
    }).toThrow();
    expect(run({ root, stdin: bash('bun install'), command: quick() }).code).toBe(0);
  });

  test('when the guard process ends first no sleep is left behind', () => {
    const root = project();

    for (let index = 0; index < 3; index += 1) {
      expect(run({ root, stdin: bash('git status'), command: quick() }).code).toBe(0);
    }

    expect(sleepers()).toEqual([]);
  });
});
