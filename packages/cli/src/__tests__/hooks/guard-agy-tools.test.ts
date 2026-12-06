import { afterAll, describe, expect, test } from 'bun:test';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { AntigravityTools } from '../../hooks/guard-tools.ts';
import { GuardInput, GuardTools, ToolVerdict } from '../../hooks/guard-pipeline/index.ts';
import type { IGuardPolicy } from '../../hooks/index.ts';
import tools from '../fixtures/antigravity-tools-1.5.25.json';
import { GUARD_MANIFEST_FILE, guardManifest } from '../helpers/guard-manifest.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const PACKAGE_ROOT = join(import.meta.dir, '..', '..', '..');
const SUPERVISOR = join(PACKAGE_ROOT, 'base', 'hooks', 'antigravity-guards.ts');
const GUARD = join(PACKAGE_ROOT, 'base', 'hooks', 'guard.ts');

const POLICY: IGuardPolicy = {
  commands: [],
  askPush: [],
  outside: 'ask',
  asks: 'ask',
  toolOwnedPaths: [],
  configModules: [],
  runnersAllow: [],
  runWorkflow: false,
};

/** A payload agy 1.5.25 sent (recorded; machine paths and ids replaced, `__ROOT__` is the project), or the same call under another tool name. */
const recorded = (opts: { name: keyof typeof tools; root: string; as?: string }): string => {
  const base = tools[opts.name];
  const renamed =
    opts.as === undefined ? base : { ...base, toolCall: { ...base.toolCall, name: opts.as } };

  return JSON.stringify(renamed).replaceAll('__ROOT__', opts.root);
};

const installedProject = (opts: { manifest?: string } = {}): string => {
  const root = createProject({
    files: {
      'package.json': '{}',
      [GUARD_MANIFEST_FILE]: opts.manifest ?? '{}',
    },
  });
  const installed = join(root, 'node_modules', '@venizia', 'vulcan');

  mkdirSync(dirname(installed), { recursive: true });
  symlinkSync(PACKAGE_ROOT, installed);

  return root;
};

const answerOf = (opts: {
  script?: string;
  args?: string[];
  stdin: string;
  root: string;
  env?: Record<string, string>;
}): { decision?: string; reason?: string; code: number | null } => {
  const result = SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, opts.script ?? SUPERVISOR, ...(opts.args ?? [])],
    cwd: opts.root,
    env: { ...process.env, ...opts.env },
    stdin: new Blob([opts.stdin]),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const parsed: { decision?: string; reason?: string } = JSON.parse(
    result.stdout.toString().trim() || '{}',
  );

  return { ...parsed, code: result.exitCode };
};

const guardInputOf = (opts: { name: keyof typeof tools; as?: string }) =>
  GuardInput.parse({
    agent: 'antigravity',
    text: recorded({ name: opts.name, root: '/p', as: opts.as }),
  });

describe('GuardInput reads the tools of agy 1.5.25 from recorded payloads', () => {
  test('run_workflow is one workflow call: its Python is not read', () => {
    const input = guardInputOf({ name: 'run_workflow' });

    expect(input.isReadable && input.calls.map((call) => call.tool)).toEqual([GuardTools.WORKFLOW]);
  });

  test.each(['read_file', 'exit_plan_mode', 'swarm', 'send_message', 'invoke_subagent'] as const)(
    '%s writes nothing itself: no call, readable',
    (name) => {
      const input = guardInputOf({ name });

      expect(input.isReadable && input.calls).toEqual([]);
    },
  );

  test('a covered tool is still read: the child write_file of a subagent is a Write call with its path', () => {
    const input = guardInputOf({ name: 'write_file' });

    expect(input.isReadable && input.calls[0]).toMatchObject({
      tool: GuardTools.WRITE,
      filePath: '/p/sub.txt',
    });
  });

  test('a tool on no list is one unknown call that names it', () => {
    const input = guardInputOf({ name: 'read_file', as: 'apply_edit' });

    expect(input.isReadable && input.calls).toEqual([
      expect.objectContaining({ tool: GuardTools.UNKNOWN, toolName: 'apply_edit' }),
    ]);
  });

  test('the covered tools stand for the guard tools, and no tool is on two lists', () => {
    const guardTools = new Set<string>([GuardTools.BASH, GuardTools.WRITE, GuardTools.EDIT]);

    expect([...AntigravityTools.COVERED.values()].every((tool) => guardTools.has(tool))).toBe(true);

    for (const name of AntigravityTools.SAFE) {
      expect(AntigravityTools.COVERED.has(name) || name === AntigravityTools.WORKFLOW).toBe(false);
    }
  });
});

describe('ToolVerdict', () => {
  const workflow = {
    tool: GuardTools.WORKFLOW,
    command: undefined,
    filePath: undefined,
    cwd: '/p',
  };
  const unknown = { ...workflow, tool: GuardTools.UNKNOWN, toolName: 'apply_edit' };

  test('run_workflow is denied by default, naming V-W-06 and the switch', () => {
    const outcome = ToolVerdict.of({ call: workflow, policy: POLICY });

    expect(outcome?.decision).toBe('deny');
    expect(outcome?.reason).toContain('V-W-06');
    expect(outcome?.reason).toContain('guard.antigravity.runWorkflow: { use: true }');
  });

  test('with the switch on it passes', () => {
    expect(
      ToolVerdict.of({ call: workflow, policy: { ...POLICY, runWorkflow: true } }),
    ).toBeUndefined();
  });

  test('an unknown tool asks and names the tool; where asks are held it is denied', () => {
    const asked = ToolVerdict.of({ call: unknown, policy: POLICY });
    const held = ToolVerdict.of({ call: unknown, policy: { ...POLICY, asks: 'deny' } });

    expect(asked?.decision).toBe('ask');
    expect(asked?.reason).toContain('apply_edit');
    expect(held?.decision).toBe('deny');
  });

  test('any other tool is not its business', () => {
    expect(
      ToolVerdict.of({ call: { ...workflow, tool: GuardTools.BASH }, policy: POLICY }),
    ).toBeUndefined();
  });
});

describe('the whole Antigravity hook on the new tools', () => {
  const on = guardManifest({ guard: { antigravity: { runWorkflow: { use: true } } } });

  test('run_workflow is denied by default and allowed when the manifest says so', () => {
    const denied = installedProject();
    const allowed = installedProject({ manifest: on });

    expect(
      answerOf({ root: denied, stdin: recorded({ name: 'run_workflow', root: denied }) }),
    ).toMatchObject({
      decision: 'deny',
      code: 0,
    });
    expect(
      answerOf({ root: allowed, stdin: recorded({ name: 'run_workflow', root: allowed }) })
        .decision,
    ).toBe('allow');
  });

  test.each([
    ['VULCAN_GUARD_ASKS', 'deny'],
    ['VULCAN_GUARD_OUTSIDE', 'deny'],
  ])('a launch environment with %s=%s ignores the switch', (name, value) => {
    const root = installedProject({ manifest: on });
    const answer = answerOf({
      root,
      stdin: recorded({ name: 'run_workflow', root }),
      env: { [name]: value },
    });

    expect(answer.decision).toBe('deny');
    expect(answer.reason).toContain('V-W-06');
  });

  test('VULCAN_GUARDS=off does not silence it', () => {
    const root = installedProject();

    expect(
      answerOf({
        root,
        stdin: recorded({ name: 'run_workflow', root }),
        env: { VULCAN_GUARDS: 'off' },
      }).decision,
    ).toBe('deny');
  });

  test('a manifest that cannot be read leaves the switch off', () => {
    const root = installedProject({ manifest: '{ not json' });

    expect(answerOf({ root, stdin: recorded({ name: 'run_workflow', root }) }).decision).toBe(
      'deny',
    );
  });

  test('a tool the guards have not seen asks, and is denied where asks are held', () => {
    const root = installedProject();
    const held = installedProject({ manifest: guardManifest({ guard: { asks: 'deny' } }) });

    expect(
      answerOf({ root, stdin: recorded({ name: 'read_file', root, as: 'apply_edit' }) }).decision,
    ).toBe('ask');
    expect(
      answerOf({ root: held, stdin: recorded({ name: 'read_file', root: held, as: 'apply_edit' }) })
        .decision,
    ).toBe('deny');
  });

  test.each(['read_file', 'exit_plan_mode', 'swarm', 'send_message', 'invoke_subagent'] as const)(
    '%s is allowed without a prompt',
    (name) => {
      const root = installedProject();

      expect(answerOf({ root, stdin: recorded({ name, root }) })).toEqual({
        decision: 'allow',
        code: 0,
      });
    },
  );

  test('a child write_file is guarded like any write: outside the project it asks', () => {
    const root = installedProject();
    const outside = recorded({ name: 'write_file', root }).replace(
      `${root}/sub.txt`,
      '/etc/vulcan-probe-outside.txt',
    );

    expect(answerOf({ root, stdin: outside }).decision).toBe('ask');
  });
});

describe('guard.ts when the guards cannot load never allows what it does not know', () => {
  /** A copy of guard.ts and of the tools list where the pipeline does not exist: the dynamic import fails. */
  const brokenCopy = (): string => {
    const folder = join(createProject({ files: {} }), 'a', 'b');

    mkdirSync(join(folder, '..', '..', 'src', 'hooks'), { recursive: true });
    mkdirSync(folder, { recursive: true });
    copyFileSync(GUARD, join(folder, 'guard.ts'));
    copyFileSync(
      join(PACKAGE_ROOT, 'src', 'hooks', 'guard-tools.ts'),
      join(folder, '..', '..', 'src', 'hooks', 'guard-tools.ts'),
    );

    return folder;
  };

  const run = (opts: { folder: string; stdin: string }) =>
    answerOf({
      script: join(opts.folder, 'guard.ts'),
      args: ['antigravity'],
      root: opts.folder,
      stdin: opts.stdin,
    });

  test('run_workflow and an unknown tool ask; a tool on the safe list passes', () => {
    const folder = brokenCopy();

    expect(run({ folder, stdin: recorded({ name: 'run_workflow', root: folder }) }).decision).toBe(
      'ask',
    );
    expect(
      run({ folder, stdin: recorded({ name: 'read_file', root: folder, as: 'apply_edit' }) })
        .decision,
    ).toBe('ask');
    expect(run({ folder, stdin: recorded({ name: 'read_file', root: folder }) }).decision).toBe(
      'allow',
    );
  });
});

describe('one list decides', () => {
  // `run_command` is the shell tool's name where a repair line is recognised: the wrapper, the supervisor and guard.ts spell it without an import.
  const NAMES = [
    ...[...AntigravityTools.COVERED.keys()].filter((name) => name !== 'run_command'),
    AntigravityTools.WORKFLOW,
    ...AntigravityTools.SAFE,
  ];

  const sourcesOf = (opts: { directory: string }): string[] =>
    readdirSync(opts.directory).flatMap((entry) => {
      const path = join(opts.directory, entry);

      if (statSync(path).isDirectory()) {
        return entry === '__tests__' || entry === 'node_modules'
          ? []
          : sourcesOf({ directory: path });
      }

      return path.endsWith('.ts') ? [path] : [];
    });

  test('no source outside guard-tools.ts spells a tool of the lists in quotes', () => {
    const files = [
      ...sourcesOf({ directory: join(PACKAGE_ROOT, 'src') }),
      ...sourcesOf({ directory: join(PACKAGE_ROOT, 'base') }),
    ].filter((path) => !path.endsWith(join('hooks', 'guard-tools.ts')));
    const spelled = files.flatMap((path) => {
      const text = readFileSync(path, 'utf8');

      return NAMES.filter((name) => text.includes(`'${name}'`) || text.includes(`"${name}"`)).map(
        (name) => `${path}: ${name}`,
      );
    });

    expect(spelled).toEqual([]);
  });
});
