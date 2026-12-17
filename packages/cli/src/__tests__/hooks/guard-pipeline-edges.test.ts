import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import {
  GuardFailure,
  GuardInput,
  GuardPipeline,
  GuardRepair,
  GuardRoot,
  GuardTools,
} from '../../hooks/guard-pipeline/index.ts';
import { ProjectGuards } from '../../hooks/project-guards.ts';
import { GUARD_CORPUS, answerOf, corpusProject } from '../helpers/guard-corpus.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { NOT_REPAIRS, REPAIRS } from '../helpers/repair-lines.helper.ts';

afterAll(removeProjects);

const GUARD = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'guard.ts');
const MANIFEST = '.agents/local/vulcan.manifest.json';

const claude = (opts: { command: string; root: string }) => {
  return GuardInput.parse({
    agent: 'claude',
    text: JSON.stringify(
      Object.fromEntries([
        ['tool_name', 'Bash'],
        ['tool_input', { command: opts.command }],
        ['cwd', opts.root],
      ]),
    ),
  });
};

describe('an event that names no tool is unreadable, for every agent', () => {
  const texts = [
    ['antigravity', '{}'],
    ['antigravity', '{"toolCall":{}}'],
    ['antigravity', '{"toolCall":{"name":7}}'],
    ['antigravity', '{"toolCall":"x"}'],
    ['codex', '{}'],
    ['codex', '{"tool_name":7}'],
    ['codex', '{"tool_input":{"command":"ls"}}'],
  ] as const;

  test.each(texts)('%s: %s', (agent, text) => {
    expect(GuardInput.parse({ agent, text }).isReadable).toBe(false);
  });

  test('a named tool that no guard covers is allowed, a covered one is read', () => {
    expect(
      GuardInput.parse({
        agent: 'antigravity',
        text: '{"toolCall":{"name":"read_file","args":{}}}',
      }),
    ).toMatchObject({ isReadable: true, calls: [] });
    expect(GuardInput.parse({ agent: 'codex', text: '{"tool_name":"Read"}' })).toMatchObject({
      isReadable: true,
      calls: [],
    });
  });

  test('the pipeline asks about it, and denies it where every ask is held', async () => {
    const plain = corpusProject({ kind: 'plain' });
    const held = corpusProject({ kind: 'held' });
    const input = GuardInput.parse({ agent: 'codex', text: '{}' });

    const asked = await GuardPipeline.run({ input, root: plain, env: {} });
    const denied = await GuardPipeline.run({ input, root: held, env: {} });

    expect(asked?.decision).toBe('ask');
    expect(denied?.decision).toBe('deny');
  });
});

describe('Antigravity: the project is the workspace, never the Cwd of the call', () => {
  test('the Cwd is the call cwd, and the workspace is the root', () => {
    const input = GuardInput.parse({
      agent: 'antigravity',
      text: JSON.stringify({
        toolCall: { name: 'run_command', args: { CommandLine: 'ls', Cwd: '/tmp' } },
        workspacePaths: ['/p'],
      }),
    });

    expect(input).toMatchObject({ isReadable: true, cwd: '/tmp', root: '/p' });
  });

  test('touch /tmp/x with Cwd /tmp is checked against the project, so it asks', async () => {
    const root = corpusProject({ kind: 'plain' });
    const result = Bun.spawnSync([process.execPath, GUARD, 'antigravity'], {
      cwd: root,
      stdin: new TextEncoder().encode(
        JSON.stringify({
          toolCall: {
            name: 'run_command',
            args: { CommandLine: 'touch /var/tmp/vulcan-cwd-never', Cwd: '/var/tmp' },
          },
          workspacePaths: [root],
        }),
      ),
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => {
          return key !== 'CLAUDE_PROJECT_DIR';
        }),
      ),
    });

    expect(JSON.parse(result.stdout.toString()).decision).toBe('ask');
  });
});

describe('GuardRoot', () => {
  test('CLAUDE_PROJECT_DIR wins', () => {
    expect(GuardRoot.of({ env: { CLAUDE_PROJECT_DIR: '/x' }, cwd: '/y' })).toBe('/x');
  });

  test('from a sub-folder, the folder with the manifest', () => {
    const root = corpusProject({ kind: 'plain' });
    const sub = join(root, 'apps', 'api');

    expect(GuardRoot.of({ env: {}, cwd: join(root, 'src') })).toBe(root);
    expect(GuardRoot.of({ env: {}, cwd: sub })).toBe(root);
  });

  test('a package installed under agent.hooksFolder does not make that folder the project', () => {
    const root = createProject({
      files: {
        [MANIFEST]: '{}',
        '.agents/guard/node_modules/@venizia/vulcan/base/hooks/x': '',
        '.agents/guard/a.txt': '',
      },
    });

    expect(GuardRoot.of({ env: {}, cwd: join(root, '.agents', 'guard') })).toBe(root);
  });

  test('the manifest wins over a package installed deeper', () => {
    const root = createProject({
      files: { [MANIFEST]: '{}', 'apps/x/node_modules/@venizia/vulcan/base/hooks/x': '' },
    });

    expect(GuardRoot.of({ env: {}, cwd: join(root, 'apps', 'x') })).toBe(root);
    expect(GuardRoot.of({ env: {}, cwd: join(root, 'apps') })).toBe(root);
  });

  test("a cwd that is a link into another project is the project it sits in: a link never loosens the session's own policy", () => {
    const outer = createProject({ files: { [MANIFEST]: '{}', 'vendor/.keep': '' } });
    const inner = createProject({ files: { [MANIFEST]: '{}', 'pkg/src/a.ts': '' } });

    symlinkSync(join(inner, 'pkg'), join(outer, 'vendor', 'b'));

    expect(GuardRoot.of({ env: {}, cwd: join(outer, 'vendor', 'b', 'src') })).toBe(outer);
    expect(inner).not.toBe(outer);
  });

  test('a cwd that no longer exists is the nearest folder above it that does, then the project', () => {
    const root = createProject({ files: { [MANIFEST]: '{}' } });

    expect(GuardRoot.of({ env: {}, cwd: join(root, 'gone', 'deeper') })).toBe(realpathSync(root));
  });

  test('every agent: a call from a sub-folder with no CLAUDE_PROJECT_DIR reads the project manifest', () => {
    const root = corpusProject({ kind: 'commands' });
    const sub = join(root, 'apps');
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => {
        return key !== 'CLAUDE_PROJECT_DIR';
      }),
    );

    const wire = (extra: Record<string, unknown>) => {
      return JSON.stringify(extra);
    };

    const events: [string, string][] = [
      [
        'claude',
        wire(
          Object.fromEntries([
            ['tool_name', 'Bash'],
            ['tool_input', { command: 'make deploy-prod' }],
            ['cwd', sub],
          ]),
        ),
      ],
      [
        'codex',
        wire(
          Object.fromEntries([
            ['tool_name', 'Bash'],
            ['tool_input', { command: 'make deploy-prod' }],
            ['cwd', sub],
          ]),
        ),
      ],
      [
        'antigravity',
        wire({
          toolCall: { name: 'run_command', args: { CommandLine: 'make deploy-prod', Cwd: sub } },
          cwd: sub,
        }),
      ],
    ];

    mkdirSync(sub, { recursive: true });

    for (const [agent, stdin] of events) {
      const result = Bun.spawnSync([process.execPath, GUARD, agent], {
        cwd: sub,
        stdin: new TextEncoder().encode(stdin),
        env,
      });

      expect(result.stdout.toString(), agent).toContain('a deploy to production');
    }
  });
});

describe('the repair line is one rule in every copy', () => {
  const alone = (() => {
    const folder = createProject({ files: {} });
    const file = join(folder, 'guard.ts');

    writeFileSync(file, readFileSync(GUARD, 'utf8'));

    return file;
  })();
  const root = createProject({ files: { 'package.json': '{}' } });

  const fallback = (command: string): string => {
    return Bun.spawnSync([process.execPath, alone, 'claude'], {
      cwd: root,
      stdin: new TextEncoder().encode(
        JSON.stringify(
          Object.fromEntries([
            ['tool_name', 'Bash'],
            ['tool_input', { command }],
            ['cwd', root],
          ]),
        ),
      ),
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    })
      .stdout.toString()
      .trim();
  };

  test('GuardRepair and the hand-written fallback pass the same lines and refuse the same lines', () => {
    for (const command of REPAIRS) {
      expect(GuardRepair.isRepair({ command }), command).toBe(true);
      expect(fallback(command), command).toBe('{"decision":"allow"}');
    }

    for (const command of [...NOT_REPAIRS, 'bun install; rm -rf x']) {
      expect(GuardRepair.isRepair({ command }), command).toBe(false);
      expect(fallback(command), command).toContain('"permissionDecision":"deny"');
    }
  });

  test('the fallback asks about JSON that is not an object and about an event with no tool, as GuardInput does', () => {
    const answer = (text: string, agent: string): string => {
      return Bun.spawnSync([process.execPath, alone, agent], {
        cwd: root,
        stdin: new TextEncoder().encode(text),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      })
        .stdout.toString()
        .trim();
    };

    for (const text of ['null', '[]', '"x"', '{}', '{"tool_name":7}']) {
      expect(answer(text, 'claude'), text).toContain('"permissionDecision":"ask"');
    }

    expect(answer('{"toolCall":{}}', 'antigravity')).toContain('"decision":"ask"');
    expect(answer('{}', 'codex')).toContain('"permissionDecision":"deny"');
  });

  test('the omp extension copy of the pattern is the same text', () => {
    const extension = readFileSync(
      join(import.meta.dir, '..', '..', '..', 'base', 'extensions', 'vulcan-guards.ts'),
      'utf8',
    );
    const source = readFileSync(GUARD, 'utf8');
    const pattern = /\/\^\\s\*\(bun \(install[\s\S]*?\)\\s\*\$\//.exec(source)?.[0];

    expect(pattern).toBeDefined();
    expect(extension).toContain(pattern ?? 'never');
  });
});

describe('GuardFailure names which way the asks are held', () => {
  test('a held write says why, with the note it was given', () => {
    const call = { tool: GuardTools.WRITE, filePath: '/p/a', command: undefined, cwd: '/p' };

    expect(
      GuardFailure.decide({ call, isHeld: true, note: 'MISSING-MANIFEST-NOTE', why: 'x' })?.reason,
    ).toContain('MISSING-MANIFEST-NOTE');
    expect(GuardFailure.decide({ call, isHeld: true, why: 'x' })?.reason).toContain('guard.asks');
  });
});

describe('the flow rule and the policy', () => {
  const spies: { mockRestore: () => void }[] = [];

  afterEach(() => {
    const pendingSpies = spies.splice(0);

    for (const spy of pendingSpies) {
      spy.mockRestore();
    }
  });

  test('a flow rule that throws is no hit and no deny', async () => {
    const root = corpusProject({ kind: 'events' });

    spies.push(
      spyOn(FlowGuard, 'inspect').mockImplementation(() => {
        throw new Error('flow broke');
      }),
    );

    const result = await GuardPipeline.run({
      input: claude({ command: 'git commit -m x', root }),
      root,
      env: {},
    });

    expect(result).toBeUndefined();
  });

  test('the flow rule is not in the static imports of the git verdict, so a line with no git never loads the events modules', () => {
    const source = readFileSync(
      join(import.meta.dir, '..', '..', 'hooks', 'guard-pipeline', 'git-verdict.ts'),
      'utf8',
    );

    expect(source).not.toMatch(/^import .*flow-guard/m);
    expect(source).toContain("await import('../flow-guard.ts')");
  });

  test('the manifest is read once for a call', async () => {
    const root = corpusProject({ kind: 'plain' });
    const read = spyOn(ProjectGuards, 'readPolicy');

    spies.push(read);

    await GuardPipeline.run({ input: claude({ command: 'git status', root }), root, env: {} });

    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('Codex output is the shape codex-guards.ts printed', () => {
  test('the corpus line that asks prints only hookSpecificOutput, as a deny that says a human must confirm', async () => {
    const guard = GUARD_CORPUS.find((item) => {
      return item.name === 'git: reset hard asks';
    });
    const root = corpusProject({ kind: 'plain' });

    if (guard === undefined) {
      throw new Error('the corpus lost its ask case');
    }

    const result = await answerOf({
      guard: { ...guard, event: guard.event.replace('"Bash"', '"Bash"') },
      root,
      command: [process.execPath, GUARD, 'codex'],
    });
    const answer = JSON.parse(result);

    expect(Object.keys(answer)).toEqual(['hookSpecificOutput']);
    expect(answer.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(answer.hookSpecificOutput.permissionDecisionReason).toContain(
      'a human must confirm this',
    );
  });
});
