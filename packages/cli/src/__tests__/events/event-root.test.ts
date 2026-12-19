import { afterAll, describe, expect, test } from 'bun:test';
import { realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventSettings, EventStore, VulzLogger } from '../../events/index.ts';
import { GuardRoot } from '../../hooks/guard-pipeline/index.ts';
import { GUARD_MANIFEST_FILE } from '../helpers/guard-manifest.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { WireRecord } from '../../events/event-input.ts';

afterAll(removeProjects);

const HOOK = join(import.meta.dir, '../../../base/hooks/event.ts');

const MANIFEST = JSON.stringify({ project: { key: 'ACME' }, events: { log: true } });

const project = (files: Record<string, string> = {}): string => {
  return realpathSync(createProject({ files: { [GUARD_MANIFEST_FILE]: MANIFEST, ...files } }));
};

describe('EventSettings.hookRootOf', () => {
  test('the payload cwd decides: a repository inside the project is its own project', () => {
    const root = project({ 'child/.git/HEAD': '' });

    expect(EventSettings.hookRootOf({ input: { cwd: join(root, 'child') }, fallback: root })).toBe(
      join(root, 'child'),
    );
  });

  test('a cwd in a subfolder is the project', () => {
    const root = project({ 'apps/x/a.ts': '' });

    expect(
      EventSettings.hookRootOf({ input: { cwd: join(root, 'apps', 'x') }, fallback: root }),
    ).toBe(root);
  });

  test.each([
    ['missing', {}],
    ['empty', { cwd: '' }],
    ['not a string', { cwd: 7 }],
    ['no payload', undefined],
  ])('a cwd that is %s: the project the agent named', (_name, input) => {
    const root = project({ 'apps/a.ts': '' });

    expect(EventSettings.hookRootOf({ input, fallback: join(root, 'apps') })).toBe(root);
  });

  test('a cwd that was deleted is the nearest marker above it', () => {
    const root = project();

    expect(
      EventSettings.hookRootOf({ input: { cwd: join(root, 'gone', 'x') }, fallback: root }),
    ).toBe(root);
  });
});

describe('EventSettings.hookRootOf stays inside the session project', () => {
  test('a cwd outside the session project is the session project, so a hook never writes to another project', () => {
    const session = project();
    const other = project();

    expect(EventSettings.hookRootOf({ input: { cwd: other }, fallback: session })).toBe(session);
    expect(EventSettings.hookRootOf({ input: { cwd: '/etc' }, fallback: session })).toBe(session);
  });

  test('a cwd at the project, or below it in a subfolder or a repository, counts', () => {
    const session = project({ 'apps/a.ts': '', 'child/.git/HEAD': '' });

    expect(EventSettings.hookRootOf({ input: { cwd: session }, fallback: session })).toBe(session);
    expect(
      EventSettings.hookRootOf({ input: { cwd: join(session, 'apps') }, fallback: session }),
    ).toBe(session);
    expect(
      EventSettings.hookRootOf({ input: { cwd: join(session, 'child') }, fallback: session }),
    ).toBe(join(session, 'child'));
  });

  test('a link that leaves the project is outside by its real path; a link that stays inside is inside', () => {
    const session = project({ 'inner/.git/HEAD': '' });
    const other = project();

    symlinkSync(other, join(session, 'out'));
    symlinkSync(join(session, 'inner'), join(session, 'in'));

    expect(
      EventSettings.hookRootOf({ input: { cwd: join(session, 'out') }, fallback: session }),
    ).toBe(session);
    expect(
      EventSettings.hookRootOf({ input: { cwd: join(session, 'in') }, fallback: session }),
    ).toBe(join(session, 'inner'));
  });

  test('a folder above the session project is outside; a sibling whose name starts like it is outside', () => {
    const session = project();

    expect(
      EventSettings.hookRootOf({ input: { cwd: join(session, '..') }, fallback: session }),
    ).toBe(session);
    expect(
      EventSettings.hookRootOf({ input: { cwd: `${session}-sibling` }, fallback: session }),
    ).toBe(session);
  });
});

describe('the guards and the events find different roots on purpose', () => {
  test('a git repository with no manifest inside a project: the guards read the outer policy, the events go to the inner repository', () => {
    const root = project({ 'inner/.git/HEAD': '', 'inner/src/a.ts': '' });
    const cwd = join(root, 'inner', 'src');

    expect(GuardRoot.of({ env: {}, cwd })).toBe(root);
    expect(EventSettings.rootOf({ cwd })).toBe(join(root, 'inner'));
  });
});

describe('event.ts writes to the project of the payload cwd', () => {
  const run = (opts: {
    cwd: string;
    payload: Record<string, unknown>;
    env: Record<string, string>;
  }) => {
    return Bun.spawnSync({
      cmd: [process.execPath, HOOK],
      cwd: opts.cwd,
      env: { ...hermeticEnv(), ...opts.env },
      stdin: new TextEncoder().encode(JSON.stringify(WireRecord.of(opts.payload))),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });
  };

  const starts = (root: string) => {
    return EventStore.readAll({ root, since: 0 }).events.filter((event) => {
      return event.type === 'session-start';
    });
  };

  test('a session opened in the parent that works in a child project: the child gets the tool-level event, the parent none', () => {
    const parent = project({ 'child/.agents/local/vulcan.manifest.json': MANIFEST });
    const child = join(parent, 'child');

    run({
      cwd: parent,
      payload: { hookEventName: 'SessionStart', sessionId: 's1', cwd: child },
      env: { CLAUDE_PROJECT_DIR: parent, VULCAN_ACTOR: 'a' },
    });

    expect(starts(child)).toHaveLength(1);
    expect(starts(parent)).toHaveLength(0);
  });

  test('with no cwd in the payload the project the agent named is used', () => {
    const parent = project();

    run({
      cwd: parent,
      payload: { hookEventName: 'SessionStart', sessionId: 's1' },
      env: { CLAUDE_PROJECT_DIR: parent, VULCAN_ACTOR: 'a' },
    });

    expect(starts(parent)).toHaveLength(1);
  });

  test('a cwd outside the session project writes nothing to the project it names', () => {
    const parent = project();
    const other = project();

    run({
      cwd: parent,
      payload: { hookEventName: 'SessionStart', sessionId: 's1', cwd: other },
      env: { CLAUDE_PROJECT_DIR: parent, VULCAN_ACTOR: 'a' },
    });

    expect(starts(other)).toHaveLength(0);
    expect(starts(parent)).toHaveLength(1);
  });
});

describe('board-stop.ts reads the log of the project of the payload cwd', () => {
  const STOP = join(import.meta.dir, '../../../base/hooks/board-stop.ts');
  const FLOW = 'VULZ-ACME-1';
  const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

  const spawn = (opts: { script: string; session: string; payload: Record<string, unknown> }) => {
    return Bun.spawnSync({
      cmd: [process.execPath, opts.script],
      cwd: opts.session,
      env: { ...hermeticEnv(), CLAUDE_PROJECT_DIR: opts.session, VULCAN_ACTOR: 'a' },
      stdin: new TextEncoder().encode(JSON.stringify(WireRecord.of(opts.payload))),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });
  };

  /** A project with a flow last said 40 minutes ago, and one edit of this session: the Stop hook holds the turn. */
  const seed = (root: string): string => {
    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: 'Sign in',
          actor: 'a',
          source: 'cli',
          flowId: FLOW,
          session: SESSION,
          steps: [{ text: 'Token', done: false }],
          now: Date.now() - 40 * 60 * 1000,
        }),
      ],
    });
    spawn({
      script: HOOK,
      session: root,
      payload: {
        hookEventName: 'PostToolUse',
        toolName: 'Edit',
        sessionId: SESSION,
        cwd: root,
        toolInput: { filePath: join(root, 'a.txt') },
      },
    });

    return root;
  };

  const stale = (): string => {
    return seed(project());
  };

  const stop = (opts: { session: string; cwd: string }): string => {
    return spawn({
      script: STOP,
      session: opts.session,
      payload: { hookEventName: 'Stop', sessionId: SESSION, cwd: opts.cwd },
    }).stdout.toString();
  };

  test('a Stop whose cwd is a child project below the session holds the turn by the child log, not the parent one', () => {
    const parent = project({ 'child/.agents/local/vulcan.manifest.json': MANIFEST });
    const child = seed(join(parent, 'child'));

    expect(JSON.parse(stop({ session: parent, cwd: child })).decision).toBe('block');
    expect(stop({ session: parent, cwd: parent })).toBe('');
  });

  test('a Stop whose cwd is another project reads the session project, never the other one', () => {
    const session = project();
    const other = stale();

    expect(JSON.parse(stop({ session: other, cwd: other })).decision).toBe('block');
    expect(stop({ session, cwd: other })).toBe('');
  });
});
