import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GuardAgents } from '../../hooks/guard-pipeline/index.ts';
import golden from '../fixtures/guard-golden.json';
import {
  answerOf,
  corpusProject,
  corpusProjects,
  GUARD_CORPUS,
} from '../helpers/guard-corpus.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const ANSWERS: Record<string, string> = golden.answers;

/** What an answer decides, in whichever shape its agent reads: Antigravity at the top, the others inside hookSpecificOutput. */
interface IAnswer {
  decision?: string;
  reason?: string;
  hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
}

const decisionOf = (answer: IAnswer): string | undefined => {
  return answer.decision ?? answer.hookSpecificOutput?.permissionDecision;
};

const reasonOf = (answer: IAnswer): string | undefined => {
  return answer.reason ?? answer.hookSpecificOutput?.permissionDecisionReason;
};

const FILE_PATH = 'file_path';

/** What `guard.ts` prints for an allow, on every agent. */
const ALLOW = '{"decision":"allow"}';

const GUARD = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'guard.ts');

const AGENTS_OF_THE_BIN = ['claude', 'antigravity', 'codex', 'omp'];

/** A line that two of the old scripts both answered: the one process prints both reasons in one answer, so the old answer is held to be inside it. */
const BOTH = new Set(['git: a program named by a variable']);

/** A call that could not be read is answered by the failure rule now, in words of its own: its decision is what is held equal. */
const isUnreadable = (opts: { name: string }): boolean => {
  return opts.name.endsWith('unreadable input asks');
};

describe('the one guard process, base/hooks/guard.ts claude', () => {
  const projects = corpusProjects();
  const plain = projects['plain'] ?? '';

  test('it names the agents GuardAgents names, in the same order', () => {
    expect(AGENTS_OF_THE_BIN).toEqual([...GuardAgents.values()]);
  });

  test.each(
    GUARD_CORPUS.filter((item) => {
      return !isUnreadable({ name: item.name }) && !BOTH.has(item.name);
    }).map((item) => {
      return [item.name, item] as const;
    }),
  )('prints what the old script printed: %s', async (_name, guard) => {
    const answer = await answerOf({
      guard,
      root: projects[guard.project] ?? '',
      command: [process.execPath, GUARD, 'claude'],
    });

    expect(answer).toBe(ANSWERS[guard.name]);
  });

  test.each(
    GUARD_CORPUS.filter((item) => {
      return isUnreadable({ name: item.name });
    }).map((item) => {
      return [item.name, item] as const;
    }),
  )('asks about an input it cannot read: %s', async (_name, guard) => {
    const answer = await answerOf({
      guard,
      root: plain,
      command: [process.execPath, GUARD, 'claude'],
    });

    expect(JSON.parse(answer).permissionDecision).toBe('ask');
  });

  test('a line two old scripts answered gets one answer that holds both reasons', async () => {
    const [guard] = GUARD_CORPUS.filter((item) => {
      return BOTH.has(item.name);
    });

    if (guard === undefined) {
      throw new Error('the corpus lost its two-script case');
    }

    const result2 = await answerOf({
      guard,
      root: plain,
      command: [process.execPath, GUARD, 'claude'],
    });
    const answer = JSON.parse(result2);
    const old = JSON.parse(ANSWERS[guard.name]);

    expect(answer.permissionDecision).toBe('deny');
    expect(answer.permissionDecisionReason).toContain(old.permissionDecisionReason);
    expect(answer.permissionDecisionReason).toContain('V-B01-001');
  });

  test('a missing or unknown agent exits 2 and prints nothing', () => {
    for (const args of [[], ['nobody']]) {
      const result = Bun.spawnSync([process.execPath, GUARD, ...args], {
        stdin: new TextEncoder().encode('{}'),
      });

      expect(result.exitCode).toBe(2);
      expect(result.stdout.toString()).toBe('');
    }
  });
});

describe('the one guard process for the other agents', () => {
  const root = corpusProject({ kind: 'plain' });
  const held = corpusProject({ kind: 'held' });
  const away = '/var/tmp/vulcan-bin-never-created';

  const spawn = (opts: {
    agent: string;
    stdin: string;
    root: string;
    env?: Record<string, string>;
  }) => {
    const result = Bun.spawnSync([process.execPath, GUARD, opts.agent], {
      cwd: opts.root,
      stdin: new TextEncoder().encode(opts.stdin),
      env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, ...opts.env },
    });

    return { code: result.exitCode, stdout: result.stdout.toString().trim() };
  };

  const antigravity = (opts: { name: string; args: Record<string, unknown>; root: string }) => {
    return JSON.stringify({
      toolCall: { name: opts.name, args: opts.args },
      workspacePaths: [opts.root],
    });
  };

  test('Antigravity: a file tool outside the project asks, the manifest is denied, a file inside and a read are allowed', () => {
    const outside = spawn({
      agent: 'antigravity',
      root,
      stdin: antigravity({ root, name: 'write_file', args: { Path: away } }),
    });
    const manifest = spawn({
      agent: 'antigravity',
      root,
      stdin: antigravity({
        root,
        name: 'edit_file',
        args: { Path: join(root, '.agents/local/vulcan.manifest.json') },
      }),
    });
    const inside = spawn({
      agent: 'antigravity',
      root,
      stdin: antigravity({ root, name: 'write_file', args: { Path: join(root, 'a.txt') } }),
    });
    const read = spawn({
      agent: 'antigravity',
      root,
      stdin: antigravity({ root, name: 'read_file', args: { Path: away } }),
    });

    expect(JSON.parse(outside.stdout).decision).toBe('ask');
    expect(JSON.parse(manifest.stdout).decision).toBe('deny');
    expect(inside.stdout).toBe('{"decision":"allow"}');
    expect(read.stdout).toBe('{"decision":"allow"}');
  });

  test('Antigravity: a covered tool with no readable field asks, and denies where every ask is held', () => {
    const lost = antigravity({ root, name: 'write_file', args: { Content: 'x' } });

    expect(JSON.parse(spawn({ agent: 'antigravity', root, stdin: lost }).stdout).decision).toBe(
      'ask',
    );
    expect(
      JSON.parse(
        spawn({ agent: 'antigravity', root: held, stdin: lost.replace(root, held) }).stdout,
      ).decision,
    ).toBe('deny');
  });

  test('Codex: an ask is printed as a deny that says a human must confirm, an unreadable patch is denied, a plain line prints nothing', () => {
    const wire = (command: string, tool = 'Bash') => {
      return JSON.stringify(
        Object.fromEntries([
          ['tool_name', tool],
          ['tool_input', { command }],
          ['cwd', root],
        ]),
      );
    };

    const patch = `*** Begin Patch\n*** Add File: ${away}\n+x\n*** End Patch`;
    const asked = spawn({ agent: 'codex', root, stdin: wire(patch, 'apply_patch') });
    const lost = spawn({
      agent: 'codex',
      root,
      stdin: wire('*** Begin Patch\r\n*** Add File: a\r\n*** End Patch', 'apply_patch'),
    });
    const quiet = spawn({ agent: 'codex', root, stdin: wire('ls -la') });

    expect(decisionOf(JSON.parse(asked.stdout))).toBe('deny');
    expect(reasonOf(JSON.parse(asked.stdout))).toContain('a human must confirm this');
    expect(decisionOf(JSON.parse(lost.stdout))).toBe('deny');
    expect(quiet.stdout).toBe(ALLOW);
  });

  test('every agent: input that is not JSON asks (Codex: denies), exit 0', () => {
    for (const agent of ['claude', 'antigravity', 'omp', 'codex']) {
      const result = spawn({ agent, root, stdin: 'not json' });
      const answer = JSON.parse(result.stdout);

      expect(result.code, agent).toBe(0);
      expect(decisionOf(answer), agent).toBe(agent === 'codex' ? 'deny' : 'ask');
    }
  });

  test('VULCAN_GUARDS=off: the git and outside guards are silent, a deploy line still asks, on every agent', () => {
    const line = (command: string) => {
      return JSON.stringify(
        Object.fromEntries([
          ['tool_name', 'Bash'],
          ['tool_input', { command }],
          ['cwd', root],
        ]),
      );
    };

    const env = { VULCAN_GUARDS: 'off' };

    for (const agent of ['claude', 'omp', 'codex']) {
      expect(
        spawn({ agent, root, env, stdin: line('git push -f origin main') }).stdout,
        agent,
      ).toBe(ALLOW);
      expect(
        reasonOf(
          JSON.parse(spawn({ agent, root, env, stdin: line('kubectl apply -f x.yaml') }).stdout),
        ),
        agent,
      ).toContain('V-W01-002');
    }

    const agy = (command: string) => {
      return antigravity({ root, name: 'run_command', args: { CommandLine: command } });
    };

    expect(
      spawn({ agent: 'antigravity', root, env, stdin: agy('git push -f origin main') }).stdout,
    ).toBe('{"decision":"allow"}');
    expect(
      JSON.parse(
        spawn({ agent: 'antigravity', root, env, stdin: agy('kubectl apply -f x.yaml') }).stdout,
      ).decision,
    ).toBe('ask');
  });
});

describe('the guard process when its own modules cannot load', () => {
  // The bin copied beside nothing: its imports fail, so the answer is the hand-written one.
  const alone = (() => {
    const folder = createProject({ files: {} });
    const file = join(folder, 'guard.ts');

    writeFileSync(file, readFileSync(GUARD, 'utf8'));

    return file;
  })();
  const root = createProject({ files: { 'package.json': '{}' } });
  const heldRoot = createProject({
    files: {
      'package.json': '{}',
      '.agents/local/vulcan.manifest.json': '{"guard":{"asks":"deny"}}',
    },
  });

  const spawn = (opts: { agent: string; stdin: string; root: string }) => {
    const result = Bun.spawnSync([process.execPath, alone, opts.agent], {
      cwd: opts.root,
      stdin: new TextEncoder().encode(opts.stdin),
      env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root },
    });

    return { code: result.exitCode, stdout: result.stdout.toString().trim() };
  };

  const wire = (tool: string, input: Record<string, unknown>) => {
    return JSON.stringify(
      Object.fromEntries([
        ['tool_name', tool],
        ['tool_input', input],
        ['cwd', root],
      ]),
    );
  };

  test('a shell call is denied, a write asks (denies when held), a repair line and an uncovered tool pass, exit 0', () => {
    const shell = spawn({ agent: 'claude', root, stdin: wire('Bash', { command: 'ls' }) });
    const write = spawn({ agent: 'claude', root, stdin: wire('Write', { [FILE_PATH]: '/p/a' }) });
    const writeHeld = spawn({
      agent: 'claude',
      root: heldRoot,
      stdin: wire('Write', { [FILE_PATH]: '/p/a' }),
    });
    const repair = spawn({
      agent: 'claude',
      root,
      stdin: wire('Bash', { command: 'bun install' }),
    });
    const more = spawn({
      agent: 'claude',
      root,
      stdin: wire('Bash', { command: 'bun install; rm -rf x' }),
    });
    const other = spawn({
      agent: 'claude',
      root,
      stdin: wire('Read', { [FILE_PATH]: '/etc/passwd' }),
    });

    expect([shell.code, write.code, repair.code]).toEqual([0, 0, 0]);
    expect(JSON.parse(shell.stdout).permissionDecision).toBe('deny');
    expect(JSON.parse(write.stdout).permissionDecision).toBe('ask');
    expect(JSON.parse(writeHeld.stdout).permissionDecision).toBe('deny');
    expect(repair.stdout).toBe(ALLOW);
    expect(JSON.parse(more.stdout).permissionDecision).toBe('deny');
    expect(other.stdout).toBe(ALLOW);
  });

  test('Antigravity and Codex get their own shapes from the hand-written answer', () => {
    const agy = spawn({
      agent: 'antigravity',
      root,
      stdin: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }),
    });
    const agyOther = spawn({
      agent: 'antigravity',
      root,
      stdin: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: '/x' } } }),
    });
    const codex = spawn({
      agent: 'codex',
      root,
      stdin: wire('apply_patch', { command: '*** Begin Patch' }),
    });

    expect(JSON.parse(agy.stdout).decision).toBe('deny');
    // With the list of harmless tools unloadable nothing is known to be harmless: even a read asks, and is never allowed.
    expect(JSON.parse(agyOther.stdout).decision).toBe('ask');
    expect(decisionOf(JSON.parse(codex.stdout))).toBe('deny');
    expect(reasonOf(JSON.parse(codex.stdout))).toContain('a human must confirm this');
  });
});
