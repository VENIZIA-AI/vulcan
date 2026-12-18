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

/** Every name of the safe lists, each with a payload recorded from agy 1.5.25. */
const SAFE_FIXTURES = [
  'read_file',
  'enter_plan_mode',
  'exit_plan_mode',
  'send_message',
  'post_message',
  'read_board',
  'swarm_wait',
  'swarm',
  'invoke_subagent',
] as const;

/** A recorded payload whose tool arguments are replaced by `args`. */
const withArgs = (opts: {
  name: keyof typeof tools;
  root: string;
  args: Record<string, unknown>;
}): string => {
  const base = tools[opts.name];

  return JSON.stringify({ ...base, toolCall: { ...base.toolCall, args: opts.args } }).replaceAll(
    '__ROOT__',
    opts.root,
  );
};

const guardInputOf = (opts: { name: keyof typeof tools; as?: string }) => {
  return GuardInput.parse({
    agent: 'antigravity',
    text: recorded({ name: opts.name, root: '/p', as: opts.as }),
  });
};

describe('GuardInput reads the tools of agy 1.5.25 from recorded payloads', () => {
  test('run_workflow is one workflow call: its Python is not read', () => {
    const input = guardInputOf({ name: 'run_workflow' });

    expect(
      input.isReadable &&
        input.calls.map((call) => {
          return call.tool;
        }),
    ).toEqual([GuardTools.WORKFLOW]);
  });

  test.each(SAFE_FIXTURES)('%s writes nothing itself: no call, readable', (name) => {
    const input = guardInputOf({ name });

    expect(input.isReadable && input.calls).toEqual([]);
  });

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

  test.each(['ask_question', 'update_steps', 'search_web', 'manage_task'])(
    '%s was never seen in a payload: it is an unknown call',
    (name) => {
      const input = guardInputOf({ name: 'read_file', as: name });

      expect(input.isReadable && input.calls).toEqual([
        expect.objectContaining({ tool: GuardTools.UNKNOWN, toolName: name }),
      ]);
    },
  );

  test.each([
    ['invoke_subagent', { Role: 'File Writer', Workspace: '/tmp/x' }],
    ['invoke_subagent', { Role: 'File Writer', Workspace: 7 }],
    ['swarm', { action: 'add', workspace: '/home/u' }],
    ['swarm', { action: 'add', workspace: 'inherit', Workspace: '/tmp/x' }],
  ] as const)('%s with a workspace of its own (%j) is an unknown call', (name, args) => {
    const input = GuardInput.parse({
      agent: 'antigravity',
      text: withArgs({ name, root: '/p', args }),
    });

    expect(input.isReadable && input.calls).toEqual([
      expect.objectContaining({ tool: GuardTools.UNKNOWN, toolName: name }),
    ]);
  });

  test.each([
    ['invoke_subagent', { Role: 'File Writer' }],
    ['swarm', { action: 'add', workspace: 'inherit' }],
  ] as const)('%s with no workspace, or inherit, writes nothing itself', (name, args) => {
    const input = GuardInput.parse({
      agent: 'antigravity',
      text: withArgs({ name, root: '/p', args }),
    });

    expect(input.isReadable && input.calls).toEqual([]);
  });

  test('the covered tools stand for the guard tools, and no tool is on two lists', () => {
    const guardTools = new Set<string>([GuardTools.BASH, GuardTools.WRITE, GuardTools.EDIT]);

    expect(
      [...AntigravityTools.COVERED.values()].every((tool) => {
        return guardTools.has(tool);
      }),
    ).toBe(true);

    for (const name of [...AntigravityTools.SAFE, ...AntigravityTools.SAFE_IN_WORKSPACE]) {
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

  test('run_workflow is denied by default, naming V-W00-001 and the switch', () => {
    const outcome = ToolVerdict.of({ call: workflow, policy: POLICY });

    expect(outcome?.decision).toBe('deny');
    expect(outcome?.reason).toContain('V-W00-001');
    expect(outcome?.reason).toContain('guard.antigravity.runWorkflow: { use: true }');
    expect(outcome?.reason).not.toMatch(/python through the shell|python3|shell/i);
  });

  test('where the launch environment holds deny the reason does not offer the switch', () => {
    const outcome = ToolVerdict.of({
      call: workflow,
      policy: POLICY,
      env: { VULCAN_GUARD_ASKS: 'deny' },
    });

    expect(outcome?.decision).toBe('deny');
    expect(outcome?.reason).toContain('launch environment');
    expect(outcome?.reason).not.toContain('{ use: true }');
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
    expect(answer.reason).toContain('V-W00-001');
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

  test.each(SAFE_FIXTURES)('%s is allowed without a prompt', (name) => {
    const root = installedProject();

    expect(answerOf({ root, stdin: recorded({ name, root }) })).toEqual({
      decision: 'allow',
      code: 0,
    });
  });

  test.each(['invoke_subagent', 'swarm'] as const)(
    '%s in a workspace of its own asks, and is denied where asks are held',
    (name) => {
      const root = installedProject();
      const held = installedProject({ manifest: guardManifest({ guard: { asks: 'deny' } }) });
      const args = name === 'swarm' ? { workspace: '/tmp/x' } : { Role: 'R', Workspace: '/tmp/x' };

      expect(answerOf({ root, stdin: withArgs({ name, root, args }) }).decision).toBe('ask');
      expect(answerOf({ root: held, stdin: withArgs({ name, root: held, args }) }).decision).toBe(
        'deny',
      );
    },
  );

  test.each(['ask_question', 'update_steps', 'search_web'])(
    '%s was never seen in a payload: it asks',
    (name) => {
      const root = installedProject();

      expect(
        answerOf({ root, stdin: recorded({ name: 'read_file', root, as: name }) }).decision,
      ).toBe('ask');
    },
  );

  test('a link out of a held project to a folder with no project keeps the project policy: a write to /etc is denied', () => {
    const root = installedProject({ manifest: guardManifest({ guard: { asks: 'deny' } }) });
    // A folder of another project that is not held: the root a link moves to when the real path is walked first.
    const outer = join(createProject({ files: { [GUARD_MANIFEST_FILE]: '{}' } }), 'inner');

    mkdirSync(outer);

    symlinkSync(outer, join(root, 'shared'));

    const stdin = JSON.stringify({
      ...JSON.parse(recorded({ name: 'write_file', root })),
      workspacePaths: [join(root, 'shared')],
      cwd: join(root, 'shared'),
    }).replace(`${root}/sub.txt`, '/etc/vulcan-probe-outside.txt');

    expect(answerOf({ root, stdin, env: { CLAUDE_PROJECT_DIR: '' } }).decision).toBe('deny');
  });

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

  const run = (opts: { folder: string; stdin: string; env?: Record<string, string> }) => {
    return answerOf({
      script: join(opts.folder, 'guard.ts'),
      args: ['antigravity'],
      root: opts.folder,
      stdin: opts.stdin,
      ...(opts.env === undefined ? {} : { env: opts.env }),
    });
  };

  test('a call from a link out of a held project is judged against that project, as the pipeline does', () => {
    const folder = brokenCopy();
    const project = createProject({
      files: { [GUARD_MANIFEST_FILE]: guardManifest({ guard: { asks: 'deny' } }) },
    });
    // A folder of another project that is not held: the root a link moves to when the real path is walked first.
    const outer = join(createProject({ files: { [GUARD_MANIFEST_FILE]: '{}' } }), 'inner');

    mkdirSync(outer);

    symlinkSync(outer, join(project, 'shared'));

    const stdin = JSON.stringify({
      ...JSON.parse(recorded({ name: 'write_file', root: project })),
      workspacePaths: [join(project, 'shared')],
    });

    expect(run({ folder, stdin, env: { CLAUDE_PROJECT_DIR: '' } }).decision).toBe('deny');
  });

  test('run_workflow is denied, an unknown tool asks, a tool on the safe list passes', () => {
    const folder = brokenCopy();

    expect(run({ folder, stdin: recorded({ name: 'run_workflow', root: folder }) }).decision).toBe(
      'deny',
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
  // `run_command` is the shell tool's name where a repair line is recognised: these files spell it without an import, and a fourth use fails.
  const SHELL_NAME_FILES = ['antigravity-guards.ts', 'guard.ts', 'hooks-json.ts'];
  // Words in a message to the owner or the model, or an unrelated shell row: not the tool's name decided on.
  const PROSE = new Map<string, string[]>([
    ['clone-checks.ts', ['run_workflow']],
    ['tool-verdict.ts', ['run_workflow']],
    ['guard.ts', ['run_workflow']],
    ['write-command-rows.ts', ['swarm']],
  ]);
  const NAMES = [
    ...AntigravityTools.COVERED.keys(),
    AntigravityTools.WORKFLOW,
    ...AntigravityTools.SAFE,
    ...AntigravityTools.SAFE_IN_WORKSPACE,
  ];
  const SOURCE = /\.(ts|mts|js|json)$/;

  const sourcesOf = (opts: { directory: string }): string[] => {
    return readdirSync(opts.directory).flatMap((entry) => {
      const path = join(opts.directory, entry);

      if (statSync(path).isDirectory()) {
        return entry === '__tests__' || entry === 'node_modules'
          ? []
          : sourcesOf({ directory: path });
      }

      return SOURCE.test(path) ? [path] : [];
    });
  };

  /** The text of a file without its comment lines: prose may name a tool, code may not spell it. */
  const codeOf = (opts: { path: string }): string => {
    return readFileSync(opts.path, 'utf8')
      .split('\n')
      .filter((line) => {
        return !/^\s*(\/\/|\/?\*)/.test(line);
      })
      .join('\n');
  };

  const isSpelled = (opts: { text: string; name: string }): boolean => {
    return new RegExp(`(?<![A-Za-z0-9_])${opts.name}(?![A-Za-z0-9_])`).test(opts.text);
  };

  test('no source outside guard-tools.ts spells a tool of the lists, in quotes, in a matcher, in a regex or in a data file', () => {
    const files = [
      ...sourcesOf({ directory: join(PACKAGE_ROOT, 'src') }),
      ...sourcesOf({ directory: join(PACKAGE_ROOT, 'base') }),
    ].filter((path) => {
      return !path.endsWith(join('hooks', 'guard-tools.ts'));
    });
    const spelled = files.flatMap((path) => {
      const text = codeOf({ path });

      return NAMES.filter((name) => {
        return (
          isSpelled({ text, name }) &&
          !(
            name === 'run_command' &&
            SHELL_NAME_FILES.some((file) => {
              return path.endsWith(file);
            })
          ) &&
          !(PROSE.get(path.split('/').pop() ?? '') ?? []).includes(name)
        );
      }).map((name) => {
        return `${path}: ${name}`;
      });
    });

    expect(spelled).toEqual([]);
  });

  test('the check sees the old matcher, a regex and a data file', () => {
    const matcher = "const GUARD_MATCHER = 'run_command|write_file|edit_file';";

    for (const text of [matcher, '/^write_file$/', '{ "matcher": "send_message" }']) {
      expect(
        NAMES.some((name) => {
          return isSpelled({ text, name });
        }),
        text,
      ).toBe(true);
    }

    expect(
      NAMES.some((name) => {
        return isSpelled({ text: 'my_read_file_tool', name });
      }),
    ).toBe(false);
  });
});
