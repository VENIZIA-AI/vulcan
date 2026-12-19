import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from '../../events/index.ts';
import { wire } from '../events/wire.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const SCRIPT = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'rules-before-edit.ts');

const MANIFEST = '.agents/local/vulcan.manifest.json';

const STORE = '.agents/local/vulz.db';

/** A project with the events log on, as `vulcan project sync` writes it. */
const project = () => {
  return createProject({ files: { [MANIFEST]: JSON.stringify({ events: { log: true } }) } });
};

const payload = (opts: { root: string; session: string }) => {
  return JSON.stringify(
    wire({
      toolName: 'Write',
      toolInput: { filePath: join(opts.root, 'src/a.ts') },
      sessionId: opts.session,
    }),
  );
};

/** The hook run as Claude Code runs it: a child process in the project, with the environment the hook sees. */
const run = (opts: {
  root: string;
  stdin: string;
  env?: Record<string, string>;
  args?: string[];
}) => {
  const env: Record<string, string> = {};

  const inherited = Object.entries(process.env);

  for (const [key, value] of inherited) {
    if (value !== undefined && key !== 'CLAUDE_PROJECT_DIR' && key !== 'VULCAN_GUARDS') {
      env[key] = value;
    }
  }

  return Bun.spawnSync([process.execPath, SCRIPT, ...(opts.args ?? [])], {
    cwd: opts.root,
    stdin: new TextEncoder().encode(opts.stdin),
    env: { ...env, ...opts.env },
  });
};

describe('base/hooks/rules-before-edit.ts as a child process', () => {
  const root = project();

  test('the first edit of a kind prints one JSON line of context, no permission, exit 0', () => {
    const result = run({ root, stdin: payload({ root, session: 'script-1' }) });
    const lines = result.stdout.toString().split('\n').filter(Boolean);

    expect(result.exitCode).toBe(0);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: expect.stringMatching(/rules search "service class code" --get 3/),
      },
    });
  });

  test('the same payload again prints nothing', () => {
    const result = run({ root, stdin: payload({ root, session: 'script-1' }) });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
  });

  test('input that is not JSON passes: exit 0, no stdout, a note on stderr', () => {
    const result = run({ root, stdin: 'not json' });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
    expect(result.stderr.toString()).toContain('the rules hook failed');
  });

  test('VULCAN_GUARDS=off passes before anything is read: exit 0, no stdout', () => {
    const result = run({
      root,
      stdin: payload({ root, session: 'script-off' }),
      env: { VULCAN_GUARDS: 'off' },
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
  });

  test('a store that cannot open passes: exit 0, no stdout, a note on stderr', () => {
    const broken = project();

    mkdirSync(join(broken, STORE), { recursive: true });

    const result = run({
      root: broken,
      stdin: payload({ root: broken, session: 'script-broken' }),
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
    expect(result.stderr.toString()).toContain('the rules hook failed');
  });
});

describe('base/hooks/rules-before-edit.ts omp as a child process', () => {
  const root = project();

  const ompCall = (opts: { session: string }) => {
    return JSON.stringify({
      event: 'tool_call',
      toolName: 'write',
      input: { path: join(root, 'src', 'a.ts') },
      sessionId: opts.session,
      cwd: root,
      root,
    });
  };

  test('the first omp write of a src file prints one JSON line of context, no permission, exit 0', () => {
    const result = run({ root, args: ['omp'], stdin: ompCall({ session: 'omp-1' }) });
    const lines = result.stdout.toString().split('\n').filter(Boolean);

    expect(result.exitCode).toBe(0);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: expect.stringContaining('rules search'),
      },
    });
  });

  test('the same omp call again prints nothing', () => {
    const result = run({ root, args: ['omp'], stdin: ompCall({ session: 'omp-1' }) });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
  });

  test('an unknown agent name passes: exit 0, no stdout, a note on stderr', () => {
    const result = run({ root, args: ['nope'], stdin: ompCall({ session: 'omp-2' }) });

    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toBe('');
    expect(result.stderr.toString()).toContain('the rules hook failed');
  });
});

describe('base/hooks/rules-before-edit.ts logs the line it shows', () => {
  const keyedProject = () => {
    return createProject({
      files: { [MANIFEST]: JSON.stringify({ project: { key: 'ACME' }, events: { log: true } }) },
    });
  };

  test('a claude edit logs one rules-shown line with the actor from the env', () => {
    const root = keyedProject();
    const result = run({
      root,
      env: { VULCAN_ACTOR: 'pnt-vulcan-1' },
      stdin: payload({ root, session: 'logged-1' }),
    });

    expect(result.exitCode).toBe(0);
    expect(
      EventStore.readAll({ root }).events.map((event) => {
        return [event.type, event.summary, event.actor];
      }),
    ).toEqual([['rules-shown', 'server', 'pnt-vulcan-1']]);
  });

  test('an omp edit logs the line with the omp actor, whatever VULCAN_ACTOR the shell had', () => {
    const root = keyedProject();
    const omp = JSON.stringify({
      event: 'tool_call',
      toolName: 'write',
      input: { path: join(root, 'src', 'a.ts') },
      sessionId: 'omp-actor-1',
      cwd: root,
      root,
    });
    const result = run({
      root,
      args: ['omp'],
      env: { VULCAN_ACTOR: 'pnt-vulcan-1' },
      stdin: omp,
    });

    expect(result.exitCode).toBe(0);
    expect(
      EventStore.readAll({ root }).events.map((event) => {
        return [event.type, event.actor];
      }),
    ).toEqual([['rules-shown', 'omp:omp-acto']]);
  });
});
