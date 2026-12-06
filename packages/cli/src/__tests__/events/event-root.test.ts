import { afterAll, describe, expect, test } from 'bun:test';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { EventSettings, EventStore } from '../../events/index.ts';
import { GuardRoot } from '../../hooks/guard-pipeline/index.ts';
import { GUARD_MANIFEST_FILE } from '../helpers/guard-manifest.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { WireRecord } from '../../events/event-input.ts';

afterAll(removeProjects);

const HOOK = join(import.meta.dir, '../../../base/hooks/event.ts');
const MANIFEST = JSON.stringify({ project: { key: 'ACME' }, events: { log: true } });

const project = (files: Record<string, string> = {}): string =>
  realpathSync(createProject({ files: { [GUARD_MANIFEST_FILE]: MANIFEST, ...files } }));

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
      EventSettings.hookRootOf({ input: { cwd: join(root, 'apps', 'x') }, fallback: '/nowhere' }),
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
      EventSettings.hookRootOf({ input: { cwd: join(root, 'gone', 'x') }, fallback: '/nowhere' }),
    ).toBe(root);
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
  }) =>
    Bun.spawnSync({
      cmd: [process.execPath, HOOK],
      cwd: opts.cwd,
      env: { ...hermeticEnv(), ...opts.env },
      stdin: new TextEncoder().encode(JSON.stringify(WireRecord.of(opts.payload))),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });

  const starts = (root: string) =>
    EventStore.readAll({ root, since: 0 }).events.filter((event) => event.type === 'session-start');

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
});
