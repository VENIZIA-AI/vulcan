import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GuardInput, GuardPipeline, GuardRepair } from '../../hooks/guard-pipeline/index.ts';
import { WriteVerdict } from '../../hooks/guard-pipeline/write-verdict.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const GUARD = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'guard.ts');

const PACKAGE = join('node_modules', '@venizia', 'vulcan');

const FOLDER = '.agents/guard';

const eventOf = (tool: string, input: Record<string, unknown>): Record<string, unknown> => {
  return Object.fromEntries([
    ['tool_name', tool],
    ['tool_input', input],
  ]);
};

const ALLOWED = [
  'bun install --cwd .agents/guard',
  'bun i --cwd .agents/guard',
  'bun install --cwd .agents/guard --frozen-lockfile --silent',
  'bun install',
];

const REFUSED = [
  'bun install --cwd .agents/other',
  'bun install --cwd .',
  'bun install --cwd ../.agents/guard',
  'bun install --cwd ../x',
  'bun install --cwd /tmp/.agents/guard',
  'bun install --cwd .agents/guard/..',
  'bun install --cwd .agents/guard && make deploy',
  'bun install --cwd .agents/guard; rm -rf x',
  'bun install --cwd $(echo .agents/guard)',
  'bun install --cwd .agents/guard --registry http://x',
  'bun add left-pad --cwd .agents/guard',
];

describe('bun install --cwd the hooks folder is a repair line only where the hooks run from that folder', () => {
  const root = createProject({ files: { 'package.json': '{}' } });
  const inFolder = join(root, FOLDER, PACKAGE, 'src', 'hooks', 'guard-pipeline');
  const isolated = join(
    root,
    FOLDER,
    'node_modules',
    '.bun',
    '@venizia+vulcan@1.0.0',
    PACKAGE,
    'src',
  );
  const inProject = join(root, PACKAGE, 'src', 'hooks', 'guard-pipeline');

  test.each(ALLOWED)('GuardRepair passes %s', (command) => {
    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder, cwd: root })).toBe(true);
  });

  test.each(REFUSED)('GuardRepair refuses %s', (command) => {
    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder, cwd: root })).toBe(false);
  });

  test('the line passes where the install is isolated, with the package under node_modules/.bun', () => {
    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: isolated,
        cwd: root,
      }),
    ).toBe(true);
  });

  test('a folder that only starts with the hooks folder name does not count', () => {
    const near = join(root, '.agents', 'guardx', PACKAGE, 'src');

    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: near,
        cwd: root,
      }),
    ).toBe(false);
  });

  test('the line passes only when the call runs in the project', () => {
    const command = 'bun install --cwd .agents/guard';
    const sub = join(root, 'apps', 'pkg');
    const another = createProject({ files: {} });

    for (const cwd of [sub, another, '/', 'apps', undefined]) {
      expect(GuardRepair.isRepair({ command, root, installedAt: inFolder, cwd }), String(cwd)).toBe(
        false,
      );
    }

    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder, cwd: root })).toBe(true);
  });

  test('a newline and a second command is refused', () => {
    const command = 'bun install --cwd .agents/guard\nmake deploy';

    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder, cwd: root })).toBe(false);
  });

  test('with no hooks folder configured the --cwd form is refused', () => {
    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: inProject,
        cwd: root,
      }),
    ).toBe(false);
    expect(
      GuardRepair.isRepair({ command: 'bun install', root, installedAt: inProject, cwd: root }),
    ).toBe(true);
  });

  test('a package in another project folder does not name this project folder', () => {
    const other = join(createProject({ files: {} }), FOLDER, PACKAGE, 'src');

    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: other,
        cwd: root,
      }),
    ).toBe(false);
  });
});

describe('the hand-written fallback of guard.ts', () => {
  const place = (opts: { folder: string; inner?: string }): { root: string; file: string } => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const file = join(root, opts.folder, opts.inner ?? '', PACKAGE, 'base', 'hooks', 'guard.ts');

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, readFileSync(GUARD, 'utf8'));

    return { root, file };
  };

  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => {
      return key !== 'CURSOR_PROJECT_DIR' && key !== 'VULCAN_GUARD_ASKS';
    }),
  );

  const answer = (opts: {
    file: string;
    root: string;
    event: Record<string, unknown>;
    env?: Record<string, string>;
  }): string => {
    return Bun.spawnSync([process.execPath, opts.file, 'claude'], {
      cwd: opts.root,
      stdin: new TextEncoder().encode(JSON.stringify({ cwd: opts.root, ...opts.event })),
      env: { ...clean, CLAUDE_PROJECT_DIR: opts.root, ...opts.env },
    })
      .stdout.toString()
      .trim();
  };

  const shell = (command: string): Record<string, unknown> => {
    return eventOf('Bash', { command });
  };

  const hooks = place({ folder: FOLDER });
  const plain = place({ folder: '' });
  const isolated = place({ folder: join(FOLDER, 'node_modules', '.bun', '@venizia+vulcan@1.0.0') });

  test('passes the line where the install is isolated', () => {
    expect(answer({ ...isolated, event: shell('bun install --cwd .agents/guard') })).toBe(
      '{"decision":"allow"}',
    );
  });

  test.each(ALLOWED)('passes %s from the hooks folder', (command) => {
    expect(answer({ ...hooks, event: shell(command) }), command).toBe('{"decision":"allow"}');
  });

  test('refuses the line from a subfolder, from another project and with no folder in the payload', () => {
    const command = 'bun install --cwd .agents/guard';
    const sub = join(hooks.root, 'apps');
    const another = createProject({ files: {} });

    for (const cwd of [sub, another]) {
      expect(answer({ ...hooks, event: { ...shell(command), cwd } }), cwd).toContain(
        '"permissionDecision":"deny"',
      );
    }

    expect(answer({ ...hooks, event: { ...shell(command), cwd: undefined } })).toContain(
      '"permissionDecision":"deny"',
    );
  });

  test('refuses a newline and a second command', () => {
    expect(
      answer({ ...hooks, event: shell('bun install --cwd .agents/guard\nmake deploy') }),
    ).toContain('"permissionDecision":"deny"');
  });

  test('on Antigravity the folder of the call is its Cwd argument', () => {
    const run = (cwd: string): string => {
      return Bun.spawnSync([process.execPath, hooks.file, 'antigravity'], {
        cwd: hooks.root,
        stdin: new TextEncoder().encode(
          JSON.stringify(
            Object.fromEntries([
              ['workspacePaths', [hooks.root]],
              [
                'toolCall',
                {
                  name: 'run_command',
                  args: Object.fromEntries([
                    ['CommandLine', 'bun install --cwd .agents/guard'],
                    ['Cwd', cwd],
                  ]),
                },
              ],
            ]),
          ),
        ),
        env: { ...clean, CLAUDE_PROJECT_DIR: hooks.root },
      })
        .stdout.toString()
        .trim();
    };

    expect(run(hooks.root)).toContain('allow');
    expect(run(join(hooks.root, 'apps'))).toContain('deny');
  });

  test.each(REFUSED)('refuses %s from the hooks folder', (command) => {
    expect(answer({ ...hooks, event: shell(command) }), command).toContain(
      '"permissionDecision":"deny"',
    );
  });

  test('refuses the --cwd form where the hooks do not run from the folder', () => {
    expect(answer({ ...plain, event: shell('bun install --cwd .agents/guard') })).toContain(
      '"permissionDecision":"deny"',
    );
    expect(answer({ ...plain, event: shell('bun install') })).toBe('{"decision":"allow"}');
  });

  const CALLS: [string, Record<string, unknown>][] = [
    [
      'a write',
      eventOf(
        'Write',
        Object.fromEntries([
          ['file_path', 'x.txt'],
          ['content', 'x'],
        ]),
      ),
    ],
    ['an edit', eventOf('Edit', Object.fromEntries([['file_path', 'x.txt']]))],
    ['an unreadable call', {}],
  ];

  test('on Cursor, Codex and Antigravity keep their own answer to a failed guard', () => {
    for (const agent of ['codex', 'antigravity']) {
      const event = agent === 'codex' ? eventOf('Bash', { command: 'make x' }) : {};
      const text = Bun.spawnSync([process.execPath, plain.file, agent], {
        cwd: plain.root,
        stdin: new TextEncoder().encode(JSON.stringify({ cwd: plain.root, ...event })),
        env: { ...clean, CLAUDE_PROJECT_DIR: plain.root, CURSOR_PROJECT_DIR: plain.root },
      }).stdout.toString();

      expect(text, agent).not.toContain('Cursor cannot ask');
    }
  });

  test.each(CALLS)('on Cursor %s is denied, where Claude Code is asked', (_name, event) => {
    expect(answer({ ...plain, event, env: { CURSOR_PROJECT_DIR: plain.root } })).toContain(
      '"permissionDecision":"deny"',
    );
    expect(answer({ ...plain, event })).toContain('"permissionDecision":"ask"');
  });
});

describe('a guard that throws, through the pipeline', () => {
  test('the repair check is given the project and the folder of the call', async () => {
    const root = createProject({ files: { 'package.json': '{}' } });
    const input = GuardInput.parse({
      agent: 'claude',
      text: JSON.stringify(
        Object.fromEntries([
          ['tool_name', 'Bash'],
          ['tool_input', { command: 'bun install --cwd .agents/guard' }],
          ['cwd', root],
        ]),
      ),
    });
    const throwing = spyOn(WriteVerdict, 'of').mockImplementation(() => {
      throw new Error('writes broke');
    });
    const repair = spyOn(GuardRepair, 'isRepair');

    try {
      const outcome = await GuardPipeline.run({ input, root, env: {} });

      expect(outcome?.decision).toBe('deny');
      expect(repair).toHaveBeenCalledWith(
        expect.objectContaining({ command: 'bun install --cwd .agents/guard', root, cwd: root }),
      );
    } finally {
      throwing.mockRestore();
      repair.mockRestore();
    }
  });
});
