import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

afterAll(removeProjects);

const HOOKS = join(import.meta.dir, '..', '..', '..', 'base', 'hooks');

/** A folder with a copy of the supervisor and a stub `guard.ts` with the given body (none: no guard.ts at all). */
const supervisorWith = (opts: { agent: string; guard: string | undefined }): string => {
  const folder = createProject({ files: {} });
  const script = join(folder, `${opts.agent}-guards.ts`);

  writeFileSync(script, readFileSync(join(HOOKS, `${opts.agent}-guards.ts`), 'utf8'));

  if (opts.guard !== undefined) {
    writeFileSync(join(folder, 'guard.ts'), opts.guard);
  }

  return script;
};

const wire = (opts: { agent: string; command: string }): string => {
  return opts.agent === 'antigravity'
    ? JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: opts.command } } })
    : JSON.stringify(
        Object.fromEntries([
          ['tool_name', 'Bash'],
          ['tool_input', { command: opts.command }],
        ]),
      );
};

const answer = (opts: {
  script: string;
  agent: string;
  command: string;
  env?: Record<string, string>;
}): string => {
  return Bun.spawnSync([process.execPath, opts.script], {
    stdin: new TextEncoder().encode(wire(opts)),
    cwd: join(opts.script, '..'),
    env: { ...process.env, ...opts.env },
  })
    .stdout.toString()
    .trim();
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isDenied = (opts: { agent: string; text: string }): boolean => {
  const parsed: unknown = JSON.parse(opts.text);
  const output = isRecord(parsed) ? parsed.hookSpecificOutput : undefined;

  return opts.agent === 'antigravity'
    ? isRecord(parsed) && parsed.decision === 'deny'
    : isRecord(output) && output.permissionDecision === 'deny';
};

const isAllowed = (opts: { agent: string; text: string }): boolean => {
  return opts.agent === 'antigravity' ? opts.text === '{"decision":"allow"}' : opts.text === '';
};

/** What `guard.ts` prints for an allow, which each supervisor turns into its agent's own allow. */
const ALLOW = '{"decision":"allow"}';

describe.each(['antigravity', 'codex'])(
  'the %s supervisor when the guard process cannot answer',
  (agent) => {
    const stubs: [string, string | undefined][] = [
      ['guard.ts is missing', undefined],
      ['guard.ts exits 3', 'process.exit(3);\n'],
      ['guard.ts prints something that is not an answer', "console.log('not an answer');\n"],
      ['guard.ts prints invalid JSON that starts with a brace', "console.log('{bad');\n"],
      [
        'guard.ts prints an answer of the wrong shape',
        agent === 'antigravity'
          ? "console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'allow' } }));\n"
          : "console.log(JSON.stringify({ decision: 'ask' }));\n",
      ],
      [
        'guard.ts prints an answer and then a log line',
        `console.log('${agent === 'antigravity' ? ALLOW : '{"hookSpecificOutput":{"permissionDecision":"deny"}}'}');\nconsole.log('trailing log line');\n`,
      ],
      ['guard.ts is zero bytes', ''],
      ['guard.ts crashes', "throw new Error('boom');\n"],
      [
        'guard.ts is killed by a signal',
        "process.kill(process.pid, 'SIGKILL');\nawait new Promise(() => {});\n",
      ],
    ];

    test.each(stubs)('%s: every call is denied, bar a repair line', (_name, guard) => {
      const script = supervisorWith({ agent, guard });

      expect(isDenied({ agent, text: answer({ script, agent, command: 'ls' }) })).toBe(true);

      for (const command of REPAIRS) {
        expect(isAllowed({ agent, text: answer({ script, agent, command }) }), command).toBe(true);
      }

      for (const command of [...NOT_REPAIRS, 'bun install; rm -rf x']) {
        expect(isDenied({ agent, text: answer({ script, agent, command }) }), command).toBe(true);
      }
    });

    test('a guard process that outlives the deadline is killed, its partial answer is not passed on, and the call is denied', () => {
      const folder = createProject({ files: {} });
      const marker = join(folder, 'pid');
      const script = supervisorWith({
        agent,
        guard: `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, String(process.pid));\nprocess.stdout.write('{"decision":"allow"');\nawait new Promise(() => {});\n`,
      });
      const text = answer({
        script,
        agent,
        command: 'ls',
        env: { VULCAN_GUARD_DEADLINE_MS: '400' },
      });

      expect(isDenied({ agent, text })).toBe(true);
      expect(text).toContain('timed out or was killed');

      const pid = Number(readFileSync(marker, 'utf8'));

      expect(() => {
        return process.kill(pid, 0);
      }).toThrow();
    });

    test('VULCAN_GUARD_DEADLINE_MS only shortens the deadline: a value that is not a positive integer is ignored', () => {
      const script = supervisorWith({ agent, guard: `console.log('${ALLOW}');\n` });

      for (const value of ['0', '-5', 'abc', '1.5', '', '1e2 ']) {
        expect(
          isAllowed({
            agent,
            text: answer({
              script,
              agent,
              command: 'ls',
              env: { VULCAN_GUARD_DEADLINE_MS: value },
            }),
          }),
          value,
        ).toBe(true);
      }

      expect(readFileSync(script, 'utf8')).toContain('Math.min(Number(asked), CAP_MS)');
    });

    test('an allow of the guard process is the agent allow', () => {
      const script = supervisorWith({ agent, guard: `console.log('${ALLOW}');\n` });

      expect(isAllowed({ agent, text: answer({ script, agent, command: 'ls' }) })).toBe(true);
    });

    test('what the guard process prints is passed on as it is', () => {
      const printed =
        agent === 'antigravity'
          ? '{"decision":"ask","reason":"x"}'
          : '{"hookSpecificOutput":{"permissionDecision":"deny"}}';
      const script = supervisorWith({ agent, guard: `console.log('${printed}');\n` });

      expect(answer({ script, agent, command: 'ls' })).toBe(printed);
    });

    test('the guard process is started with the agent name, and without a CLAUDE_PROJECT_DIR the supervisor inherited', () => {
      const script = supervisorWith({
        agent,
        guard: `console.log(JSON.stringify({ decision: 'ask', hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: process.argv[2] + ':' + String(process.env.CLAUDE_PROJECT_DIR) } }));\n`,
      });
      const text = answer({
        script,
        agent,
        command: 'ls',
        env: { CLAUDE_PROJECT_DIR: '/elsewhere' },
      });

      expect(text).toContain(`${agent}:undefined`);
      expect(text).not.toContain('/elsewhere');
    });
  },
);

describe('the Antigravity fallback of guard.ts, when its modules cannot load, in a held project', () => {
  test('a write is denied: the project is the workspace of the event, not where the hook runs', () => {
    const root = createProject({
      files: { '.agents/local/vulcan.manifest.json': '{"guard":{"asks":"deny"}}' },
    });
    const hooks = join(root, '.agents');

    // Beside neither src/ nor node_modules, so the imports of guard.ts fail and its hand-written answer is the one read.
    writeFileSync(join(hooks, 'guard.ts'), readFileSync(join(HOOKS, 'guard.ts'), 'utf8'));
    writeFileSync(
      join(hooks, 'antigravity-guards.ts'),
      readFileSync(join(HOOKS, 'antigravity-guards.ts'), 'utf8'),
    );

    const write = (workspacePaths: string[]): string => {
      return JSON.stringify({
        toolCall: { name: 'write_to_file', args: { TargetFile: join(root, 'a.txt') } },
        workspacePaths,
      });
    };

    const stdins = [write([root]), write([])];

    for (const stdin of stdins) {
      const result = Bun.spawnSync([process.execPath, join(hooks, 'antigravity-guards.ts')], {
        stdin: new TextEncoder().encode(stdin),
        cwd: hooks,
        env: { ...process.env, VULCAN_GUARD_ASKS: '' },
      });
      const parsed: unknown = JSON.parse(result.stdout.toString());

      expect(isRecord(parsed) ? parsed.decision : undefined).toBe('deny');
    }
  });
});

describe('the repair line of the supervisors', () => {
  test('both supervisors carry the same pattern as the guard process', () => {
    const pattern = /\/\^\\s\*\(bun \(install[\s\S]*?\)\\s\*\$\//;
    const guard = pattern.exec(readFileSync(join(HOOKS, 'guard.ts'), 'utf8'))?.[0];

    expect(guard).toBeDefined();

    const guardFiles = [
      join(HOOKS, 'antigravity-guards.ts'),
      join(HOOKS, 'codex-guards.ts'),
      join(HOOKS, '..', 'extensions', 'vulcan-guards.ts'),
    ];

    for (const file of guardFiles) {
      expect(readFileSync(file, 'utf8'), file).toContain(guard ?? 'never');
    }
  });
});
