import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { EventLog, EventStore, VulzLogger } from '../../events/index.ts';
import type { TFlowState } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';
const HOOK = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'event.ts');
const A = 'VULZ-ACME-1';
const B = 'VULZ-ACME-2';
const NAMED = 'VULZ-ACME-3';

const project = (): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });
};

const flow = (opts: { root: string; id: string; ago: number; state?: TFlowState }) => {
  const now = Date.now() - opts.ago;

  VulzLogger.commit({
    source: 'cli',
    root: opts.root,
    events: [
      EventLog.build({
        type: 'flow',
        summary: 't',
        actor: 'a',
        source: 'cli',
        flowId: opts.id,
        session: SESSION,
        now,
        ...(opts.state === undefined
          ? {}
          : { said: { state: opts.state, by: 'a', at: new Date(now).toISOString() } }),
      }),
    ],
  });
};

/** The flow of the line the real hook writes for a command: `none` for a line with no flow. */
const recorded = (opts: { root: string; command?: string; session?: string }): string => {
  SpawnUtility.spawnSyncBounded({
    cmd: [process.execPath, HOOK],
    cwd: opts.root,
    env: { ...process.env, CLAUDE_PROJECT_DIR: opts.root, VULCAN_ACTOR: 'a' },
    stdin: new TextEncoder().encode(
      JSON.stringify(
        wire({
          hookEventName: 'PostToolUse',
          toolName: 'Bash',
          sessionId: opts.session ?? SESSION,
          cwd: opts.root,
          toolInput: { command: opts.command ?? 'git commit -m x' },
          toolResponse: {},
        }),
      ),
    ),
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const line = EventStore.readAll({ root: opts.root }).events.findLast((event) => {
    return event.type === 'commit' || event.type === 'pr';
  });

  return line === undefined ? 'no line' : (line.flowId ?? 'none');
};

const two = (first: TFlowState | undefined, second: TFlowState | undefined): string => {
  const root = project();

  flow({ root, id: A, ago: 2000, ...(first === undefined ? {} : { state: first }) });
  flow({ root, id: B, ago: 1000, ...(second === undefined ? {} : { state: second }) });

  return root;
};

describe('a commit is recorded on a flow it may go on', () => {
  test.each([
    ['doing', 'waiting'],
    ['doing', 'todo'],
    ['ask', 'waiting'],
    ['ask', 'todo'],
  ] as const)('A %s, B newer and %s: recorded on A, a pull request too', (first, second) => {
    const root = two(first, second);

    expect(recorded({ root })).toBe(A);
    expect(recorded({ root, command: 'gh pr create --base develop' })).toBe(A);
  });

  test.each([
    ['todo', 'waiting'],
    ['waiting', 'todo'],
  ] as const)(
    'only flows it may not go on (%s, %s): the newest open one, as before',
    (first, second) => {
      expect(recorded({ root: two(first, second) })).toBe(B);
    },
  );

  test.each([
    [undefined, undefined, B],
    [undefined, 'waiting', A],
    ['doing', undefined, B],
    ['todo', undefined, B],
    ['done', 'todo', B],
  ] as const)('stated and unstated flows: %s then %s goes to %s', (first, second, expected) => {
    expect(recorded({ root: two(first, second) })).toBe(expected);
  });

  test('with no session id the line takes no flow, as before', () => {
    expect(recorded({ root: two('doing', 'waiting'), session: '' })).toBe('none');
  });

  test('the flow the branch names is taken as before, whatever its state', () => {
    const root = two('doing', 'waiting');

    flow({ root, id: NAMED, ago: 3000, state: 'todo' });
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/feature/${NAMED}-x\n`);
    expect(recorded({ root })).toBe(NAMED);
  });

  test('"Flow:" in the message does not change the choice, as before', () => {
    expect(
      recorded({ root: two('doing', 'waiting'), command: `git commit -m "Flow: ${B} x"` }),
    ).toBe(A);
  });
});
