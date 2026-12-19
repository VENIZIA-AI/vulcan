import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GuardRepair } from '../../hooks/guard-pipeline/index.ts';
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
    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder })).toBe(true);
  });

  test.each(REFUSED)('GuardRepair refuses %s', (command) => {
    expect(GuardRepair.isRepair({ command, root, installedAt: inFolder })).toBe(false);
  });

  test('the line passes where the install is isolated, with the package under node_modules/.bun', () => {
    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: isolated,
      }),
    ).toBe(true);
  });

  test('a folder that only starts with the hooks folder name does not count', () => {
    const near = join(root, '.agents', 'guardx', PACKAGE, 'src');

    expect(
      GuardRepair.isRepair({ command: 'bun install --cwd .agents/guard', root, installedAt: near }),
    ).toBe(false);
  });

  test('with no hooks folder configured the --cwd form is refused', () => {
    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: inProject,
      }),
    ).toBe(false);
    expect(GuardRepair.isRepair({ command: 'bun install', root, installedAt: inProject })).toBe(
      true,
    );
  });

  test('a package in another project folder does not name this project folder', () => {
    const other = join(createProject({ files: {} }), FOLDER, PACKAGE, 'src');

    expect(
      GuardRepair.isRepair({
        command: 'bun install --cwd .agents/guard',
        root,
        installedAt: other,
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

  const answer = (opts: {
    file: string;
    root: string;
    event: Record<string, unknown>;
    env?: Record<string, string>;
  }): string => {
    return Bun.spawnSync([process.execPath, opts.file, 'claude'], {
      cwd: opts.root,
      stdin: new TextEncoder().encode(JSON.stringify({ cwd: opts.root, ...opts.event })),
      env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, ...opts.env },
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

  test.each(CALLS)('on Cursor %s is denied, where Claude Code is asked', (_name, event) => {
    expect(answer({ ...plain, event, env: { CURSOR_PROJECT_DIR: plain.root } })).toContain(
      '"permissionDecision":"deny"',
    );
    expect(answer({ ...plain, event })).toContain('"permissionDecision":"ask"');
  });
});
