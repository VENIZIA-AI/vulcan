import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { SPAWN_TIMEOUT_MS } from '@venizia/dev-configs/testing';
import { CLAUDE_GUARD_COMMAND, quiet } from '../helpers/claude-guard.helper.ts';

afterAll(removeProjects);

const HOOKS = join(import.meta.dir, '..', '..', '..', 'base', 'hooks');

/** What `vulcan project sync` renders from the config below for the guards: the hooks read this. */
const MANIFEST = guardManifest({ guard: { toolOwnedPaths: ['/srv/store/**'] } });

const CONFIG =
  "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } }, guard: { toolOwnedPaths: ['/srv/store/**'] } };\n";

// One guard process answers every guard that covers the call; a guard `hook` names selects nothing. Other hooks keep their own file.
const runHook = async (opts: {
  hook: string;
  stdin: string;
  root: string;
  env?: Record<string, string>;
}) => {
  const command = opts.hook.startsWith('guard-')
    ? CLAUDE_GUARD_COMMAND
    : [process.execPath, join(HOOKS, `${opts.hook}.ts`)];
  const child = Bun.spawn(command, {
    cwd: opts.root,
    stdin: new TextEncoder().encode(opts.stdin),
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, ...opts.env },
    timeout: SPAWN_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  const stdoutResponse = new Response(child.stdout);
  const stdout = await stdoutResponse.text();

  const result = await child.exited;

  return { code: result, stdout: quiet({ stdout }) };
};

const bash = (opts: { command: string; cwd: string }): string => {
  return `{"tool_name":"Bash","tool_input":{"command":${JSON.stringify(opts.command)}},"cwd":${JSON.stringify(opts.cwd)}}`;
};

describe('the guard-git hook', () => {
  const root = createProject({ files: {} });

  test('denies deleting develop, naming V-W00-001', async () => {
    const result = await runHook({
      hook: 'guard-git',
      root,
      stdin: bash({ command: 'git push origin --delete develop', cwd: root }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(result.code).toBe(0);
    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('V-W00-001');
  });

  test('asks for a reset --hard', async () => {
    const result = await runHook({
      hook: 'guard-git',
      root,
      stdin: bash({ command: 'git reset --hard', cwd: root }),
    });

    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('ask');
  });

  test.each([
    ['a pull request with no base', 'gh pr create --title x --body y', '--base'],
    ['a package run by name', 'bunx ardor codemod', 'bun node_modules/.bin/ardor'],
    ['a program named by a variable', 'tool=git; $tool status', 'literal'],
  ])(
    'denies %s with the way to write it again, and does not hand it to the owner',
    async (_name, command, hint) => {
      const result = await runHook({
        hook: 'guard-git',
        root,
        stdin: bash({ command, cwd: root }),
      });
      const decision = JSON.parse(result.stdout).hookSpecificOutput;

      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain('Write it again');
      expect(decision.permissionDecisionReason).toContain(hint);
      expect(decision.permissionDecisionReason).not.toContain('Hand the exact command');
    },
  );

  test('a denial only the owner can lift is still handed to the owner, a fix beside it or not', async () => {
    const result = await runHook({
      hook: 'guard-git',
      root,
      stdin: bash({ command: 'git push --force origin main; gh pr create --fill', cwd: root }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('Hand the exact command');
  });

  test('asks, and never blocks, on input it cannot read', async () => {
    for (const stdin of [
      'not json',
      '[1]',
      '{"tool_name":"Bash","tool_input":{"command":5}}',
      '{"tool_name":"Bash","tool_input":{}}',
    ]) {
      const result = await runHook({ hook: 'guard-git', root, stdin });
      const decision = JSON.parse(result.stdout).hookSpecificOutput;

      expect(result.code).toBe(0);
      expect(decision.permissionDecision).toBe('ask');
      expect(decision.permissionDecisionReason).toContain('A VULCAN guard failed (');
    }
  });

  test('is silent for a plain command, and with the kill switch on', async () => {
    const result = await runHook({
      hook: 'guard-git',
      root,
      stdin: bash({ command: 'git status', cwd: root }),
    });
    expect(result).toEqual({ code: 0, stdout: '' });
    const result3 = await runHook({
      hook: 'guard-git',
      root,
      env: { VULCAN_GUARDS: 'off' },
      stdin: bash({ command: 'git push -f origin main', cwd: root }),
    });
    expect(result3).toEqual({ code: 0, stdout: '' });
  });
});

describe('the guard-outside hook', () => {
  const root = createProject({
    files: { '.configs/vulcan.config.mts': CONFIG, [GUARD_MANIFEST_FILE]: MANIFEST },
  });

  test('asks, naming the path and V-B01-001, for a write outside the project', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command: 'mkdir /var/tmp/vulcan-outside-test', cwd: root }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(decision.permissionDecision).toBe('ask');
    expect(decision.permissionDecisionReason).toContain('V-B01-001');
    expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test');
  });

  test('denies, naming V-B01-001 and the place to use, a write into the agent tool scratchpad', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({
        command: 'cd /tmp/claude-1000/-home-user-project/0b1c2d3e/scratchpad && echo x > out.ts',
        cwd: root,
      }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(result.code).toBe(0);
    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('V-B01-001');
    expect(decision.permissionDecisionReason).toContain('scratchpad');
    expect(decision.permissionDecisionReason).toContain('.agents/tmp/');
  });

  test('a deny wins when one call touches the scratchpad and another outside path', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({
        command: 'mkdir /var/tmp/vulcan-outside-test && touch /tmp/claude-1000/p/s/scratchpad/a',
        cwd: root,
      }),
    });

    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test');
    expect(decision.permissionDecisionReason).toContain('/tmp/claude-1000/p/s/scratchpad/a');
  });

  test('allows a path the project config lists in guard.toolOwnedPaths', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command: 'touch /srv/store/a.bin', cwd: root }),
    });

    expect(result).toEqual({ code: 0, stdout: '' });
  });

  test('asks, and never blocks, on input it cannot read', async () => {
    for (const stdin of ['not json', '[1]', '{"tool_input":{"command":"ls"}}']) {
      const result = await runHook({ hook: 'guard-outside', root, stdin });
      const decision = JSON.parse(result.stdout).hookSpecificOutput;

      expect(result.code).toBe(0);
      expect(decision.permissionDecision).toBe('ask');
      expect(decision.permissionDecisionReason).toContain('A VULCAN guard failed (');
    }
  });

  test.each([
    'echo x > $f',
    'for f in $(ls); do echo x > $f.log; done',
    'bun -e "const a = `$(echo hi)`; console.log(a)"',
    'echo x > $(mktemp)',
  ])(
    'denies, never asks, a call it cannot read, and says how to write it again: %s',
    async (command) => {
      const result = await runHook({
        hook: 'guard-outside',
        root,
        stdin: bash({ command, cwd: root }),
      });
      const decision = JSON.parse(result.stdout).hookSpecificOutput;

      expect(result.code).toBe(0);
      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain('V-B01-001');
      expect(decision.permissionDecisionReason).toContain('could not be read');
      expect(decision.permissionDecisionReason).toContain('literal path');
      expect(decision.permissionDecisionReason).toContain('.agents/tmp/<task>/');
      expect(decision.permissionDecisionReason).not.toContain('Confirm only if');
    },
  );

  test.each([
    'S=.agents/tmp/x; echo x > $S/a',
    'export X=.agents/tmp/y; echo x > $X/a',
    'for i in 1 2; do echo x > .agents/tmp/f$i.log; done',
  ])('is silent for a variable it can resolve to a folder of the project: %s', async (command) => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command, cwd: root }),
    });

    expect(result).toEqual({ code: 0, stdout: '' });
  });

  test('a resolved variable that points outside the project still asks', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command: 'S=/var/tmp/vulcan-outside-test; echo x > $S/a', cwd: root }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(decision.permissionDecision).toBe('ask');
    expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test');
  });

  test.each([
    'ln -s ../victim s; echo pwned > s',
    'ln ../victim h',
    'ln -s .. lnk; cd lnk; echo x > pwn',
  ])(
    'denies a link to a path outside the project, and says how to link inside: %s',
    async (command) => {
      const result = await runHook({
        hook: 'guard-outside',
        root,
        stdin: bash({ command, cwd: root }),
      });
      const decision = JSON.parse(result.stdout).hookSpecificOutput;

      expect(result.code).toBe(0);
      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain('V-B01-001');
      expect(decision.permissionDecisionReason).toMatch(/link|cannot be checked/);
      expect(decision.permissionDecisionReason).toContain('Nothing was run');
    },
  );

  test('a link to a path inside the project is silent', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command: 'ln -s node_modules/.bin/vulcan .agents/tmp/v', cwd: root }),
    });

    expect(result).toEqual({ code: 0, stdout: '' });
  });

  test('is silent inside the project, and with the kill switch on', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root,
      stdin: bash({ command: 'mkdir -p .agents/tmp/x', cwd: root }),
    });
    expect(result).toEqual({ code: 0, stdout: '' });
    const result3 = await runHook({
      hook: 'guard-outside',
      root,
      env: { VULCAN_GUARDS: 'off' },
      stdin: bash({ command: 'mkdir /var/tmp/x', cwd: root }),
    });
    expect(result3).toEqual({ code: 0, stdout: '' });
  });
});

describe('the guard-outside hook with guard.outside set', () => {
  const configOf = (opts: { outside: string }) => {
    return `export default { agent: { rules: { 'V-W02-001': 'on-user-word' } }, guard: { outside: '${opts.outside}', toolOwnedPaths: ['/srv/store/**'] } };\n`;
  };

  const manifestOf = (opts: { outside: string }) => {
    return guardManifest({ guard: { outside: opts.outside, toolOwnedPaths: ['/srv/store/**'] } });
  };

  const denyRoot = createProject({
    files: {
      '.configs/vulcan.config.mts': configOf({ outside: 'deny' }),
      [GUARD_MANIFEST_FILE]: manifestOf({ outside: 'deny' }),
    },
  });
  const askRoot = createProject({
    files: {
      '.configs/vulcan.config.mts': configOf({ outside: 'ask' }),
      [GUARD_MANIFEST_FILE]: manifestOf({ outside: 'ask' }),
    },
  });
  const brokenRoot = createProject({
    files: {
      '.configs/vulcan.config.mts': configOf({ outside: 'maybe' }),
      [GUARD_MANIFEST_FILE]: manifestOf({ outside: 'maybe' }),
    },
  });

  test('deny refuses a write outside the project, naming V-B01-001, the path and the place to use', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root: denyRoot,
      stdin: bash({ command: 'echo x > /var/tmp/vulcan-outside-test', cwd: denyRoot }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(result.code).toBe(0);
    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('V-B01-001');
    expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test');
    expect(decision.permissionDecisionReason).toContain('.agents/tmp/');
    expect(decision.permissionDecisionReason).toContain('guard.toolOwnedPaths');
    expect(decision.permissionDecisionReason).toContain('Nothing was written');
    expect(decision.permissionDecisionReason).not.toContain('confirm only if');
  });

  test('ask keeps asking, the same as no setting', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root: askRoot,
      stdin: bash({ command: 'echo x > /var/tmp/vulcan-outside-test', cwd: askRoot }),
    });

    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('ask');
  });

  test('a store listed in guard.toolOwnedPaths and a write inside the project still pass', async () => {
    const listed = await runHook({
      hook: 'guard-outside',
      root: denyRoot,
      stdin: bash({ command: 'touch /srv/store/a.bin', cwd: denyRoot }),
    });
    const inside = await runHook({
      hook: 'guard-outside',
      root: denyRoot,
      stdin: bash({ command: 'mkdir -p .agents/tmp/x', cwd: denyRoot }),
    });

    expect(listed).toEqual({ code: 0, stdout: '' });
    expect(inside).toEqual({ code: 0, stdout: '' });
  });

  const fileTool = (opts: { tool: string; path: string; cwd: string }): string => {
    return JSON.stringify(
      Object.fromEntries([
        ['tool_name', opts.tool],
        ['tool_input', Object.fromEntries([['file_path', opts.path]])],
        ['cwd', opts.cwd],
      ]),
    );
  };

  test.each(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])(
    'deny refuses a %s outside the project, and one inside passes',
    async (tool) => {
      const outside = await runHook({
        hook: 'guard-outside',
        root: denyRoot,
        stdin: fileTool({ tool, path: '/var/tmp/vulcan-outside-test.md', cwd: denyRoot }),
      });
      const inside = await runHook({
        hook: 'guard-outside',
        root: denyRoot,
        stdin: fileTool({ tool, path: join(denyRoot, 'docs', 'a.md'), cwd: denyRoot }),
      });
      const decision = JSON.parse(outside.stdout).hookSpecificOutput;

      expect(decision.permissionDecision).toBe('deny');
      expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test.md');
      expect(inside).toEqual({ code: 0, stdout: '' });
    },
  );

  test('deny with the scratchpad: still one deny, and it names the scratchpad and the other path', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root: denyRoot,
      stdin: bash({
        command: 'mkdir /var/tmp/vulcan-outside-test && touch /tmp/claude-1000/p/s/scratchpad/a',
        cwd: denyRoot,
      }),
    });
    const decision = JSON.parse(result.stdout).hookSpecificOutput;

    expect(decision.permissionDecision).toBe('deny');
    expect(decision.permissionDecisionReason).toContain('scratchpad');
    expect(decision.permissionDecisionReason).toContain('/var/tmp/vulcan-outside-test');
    expect(decision.permissionDecisionReason).toContain('/tmp/claude-1000/p/s/scratchpad/a');
  });

  test('a key this VULCAN does not know in the config changes nothing: the synced deny still denies', async () => {
    const typoRoot = createProject({
      files: {
        '.configs/vulcan.config.mts':
          "export default { agent: { rules: { 'V-W02-001': 'on-user-word' } }, guard: { outside: 'deny', notAKey: true } };\n",
        [GUARD_MANIFEST_FILE]: guardManifest({ guard: { outside: 'deny' } }),
      },
    });
    const result = await runHook({
      hook: 'guard-outside',
      root: typoRoot,
      stdin: bash({ command: 'echo x > /var/tmp/vulcan-outside-test', cwd: typoRoot }),
    });

    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });

  test('a value of the manifest that is not deny reads as ask', async () => {
    const result = await runHook({
      hook: 'guard-outside',
      root: brokenRoot,
      stdin: bash({ command: 'echo x > /var/tmp/vulcan-outside-test', cwd: brokenRoot }),
    });

    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe('ask');
  });
});

describe('the subagent-start hook', () => {
  const root = createProject({
    files: { '.configs/vulcan.config.mts': CONFIG, '.agents/rules.md': '# r\n' },
  });

  test('adds the small subagent card as context: the gates, not the digest or the project table', async () => {
    const result = await runHook({
      hook: 'subagent-start',
      root,
      stdin: '{"hook_event_name":"SubagentStart","agent_type":"general-purpose","agent_id":"a1"}',
    });
    const output = JSON.parse(result.stdout).hookSpecificOutput;

    expect(result.code).toBe(0);
    expect(output.hookEventName).toBe('SubagentStart');
    expect(output.additionalContext).toContain('V-B01-001');
    expect(output.additionalContext).toContain('No git writes');
    expect(output.additionalContext.length).toBeLessThanOrEqual(1600);
    expect(output.additionalContext).not.toContain('The rules sessions drop most');
    expect(output.additionalContext).not.toContain("This project's own rules\n");
  });
});

describe('the kill switch does not depend on the install being healthy', () => {
  test('with its modules unloadable the guard process says so and denies a shell call, the kill switch included', async () => {
    // A copy of the hook where `../../src/hooks/*` does not exist: the import fails.
    const broken = join(createProject({ files: {} }), 'a', 'b');

    mkdirSync(broken, { recursive: true });
    copyFileSync(join(HOOKS, 'guard.ts'), join(broken, 'guard.ts'));

    const run = async (env: Record<string, string>) => {
      const child = Bun.spawn([process.execPath, join(broken, 'guard.ts'), 'claude'], {
        stdin: new TextEncoder().encode(bash({ command: 'ls', cwd: broken })),
        stdout: 'pipe',
        stderr: 'pipe',
        env: { ...process.env, ...env },
        timeout: SPAWN_TIMEOUT_MS,
        killSignal: 'SIGKILL',
      });
      const stderrResponse = new Response(child.stderr);
      const stderr = await stderrResponse.text();
      const stdoutResponse = new Response(child.stdout);
      const stdout = await stdoutResponse.text();

      const result = await child.exited;

      return { code: result, stderr, stdout };
    };

    const failing = await run({});
    const off = await run({ VULCAN_GUARDS: 'off' });

    expect(failing.code).toBe(0);
    expect(failing.stderr).toContain('the guard failed');
    expect(failing.stdout).toContain('"permissionDecision":"deny"');
    // The hand-written answer cannot tell what the guards would have said, so VULCAN_GUARDS=off does not silence it.
    expect(off.code).toBe(0);
    expect(off.stdout).toContain('"permissionDecision":"deny"');
  });
});
