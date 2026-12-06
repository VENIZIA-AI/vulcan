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

const wire = (opts: { agent: string; command: string }): string =>
  opts.agent === 'antigravity'
    ? JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: opts.command } } })
    : JSON.stringify(
        Object.fromEntries([
          ['tool_name', 'Bash'],
          ['tool_input', { command: opts.command }],
        ]),
      );

const answer = (opts: { script: string; agent: string; command: string }): string =>
  Bun.spawnSync([process.execPath, opts.script], {
    stdin: new TextEncoder().encode(wire(opts)),
    cwd: join(opts.script, '..'),
  })
    .stdout.toString()
    .trim();

const isDenied = (opts: { agent: string; text: string }): boolean =>
  opts.agent === 'antigravity'
    ? JSON.parse(opts.text).decision === 'deny'
    : JSON.parse(opts.text).hookSpecificOutput.permissionDecision === 'deny';

const isAllowed = (opts: { agent: string; text: string }): boolean =>
  opts.agent === 'antigravity' ? opts.text === '{"decision":"allow"}' : opts.text === '';

describe.each(['antigravity', 'codex'])(
  'the %s supervisor when the guard process cannot answer',
  (agent) => {
    const stubs: [string, string | undefined][] = [
      ['guard.ts is missing', undefined],
      ['guard.ts exits 3', 'process.exit(3);\n'],
      ['guard.ts prints something that is not an answer', "console.log('not an answer');\n"],
      ['guard.ts crashes', "throw new Error('boom');\n"],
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

    test('what the guard process prints is passed on as it is', () => {
      const printed =
        agent === 'antigravity'
          ? '{"decision":"ask","reason":"x"}'
          : '{"hookSpecificOutput":{"permissionDecision":"deny"}}';
      const script = supervisorWith({ agent, guard: `console.log('${printed}');\n` });

      expect(answer({ script, agent, command: 'ls' })).toBe(printed);
    });

    test('the guard process is started with the agent name, and without CLAUDE_PROJECT_DIR', () => {
      const script = supervisorWith({
        agent,
        guard: `console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: process.argv[2] + ':' + String(process.env.CLAUDE_PROJECT_DIR) } }));\n`,
      });
      const text = answer({ script, agent, command: 'ls' });

      expect(text).toContain(`${agent}:undefined`);
    });
  },
);

describe('the repair line of the supervisors', () => {
  test('both supervisors carry the same pattern as the guard process', () => {
    const pattern = /\/\^\\s\*\(bun \(install[\s\S]*?\)\\s\*\$\//;
    const guard = pattern.exec(readFileSync(join(HOOKS, 'guard.ts'), 'utf8'))?.[0];

    expect(guard).toBeDefined();

    for (const agent of ['antigravity', 'codex']) {
      expect(readFileSync(join(HOOKS, `${agent}-guards.ts`), 'utf8')).toContain(guard ?? 'never');
    }
  });
});
