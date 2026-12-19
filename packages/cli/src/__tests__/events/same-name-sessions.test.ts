import { afterAll, describe, expect, test } from 'bun:test';
import {
  BoardStop,
  EventHook,
  EventLog,
  EventStore,
  FlowState,
  FlowSteps,
  PromptContext,
  VulzLogger,
} from '../../events/index.ts';
import type { IEvent, TGitActivity } from '../../events/index.ts';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const T0 = Date.parse('2026-11-23T09:00:00Z');

const NAME = 'pnt-vulcan-1';

const FIRST = '11111111-aaaa-4bbb-8ccc-000000000001';

const SECOND = '22222222-aaaa-4bbb-8ccc-000000000002';

const OWN = 'VULZ-ACME-1';

const OTHER = 'VULZ-ACME-2';

const flowLine = (opts: { root: string; flowId: string; at: number; session?: string }): void => {
  VulzLogger.commit({
    source: 'cli',
    root: opts.root,
    events: [
      EventLog.build({
        type: 'flow',
        summary: `Work of ${opts.flowId}`,
        actor: NAME,
        source: 'cli',
        flowId: opts.flowId,
        steps: [{ text: `Step of ${opts.flowId}`, done: false }],
        ...(opts.session === undefined ? {} : { session: opts.session }),
        now: opts.at,
      }),
    ],
  });
};

/** Two sessions with one name, working at once: the second wrote its flow line after the first. */
const project = (): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });

  flowLine({ root, flowId: OWN, at: T0, session: FIRST });
  flowLine({ root, flowId: OTHER, at: T0 + 1000, session: SECOND });

  return root;
};

const log = (root: string): IEvent[] => {
  return EventStore.readAll({ root }).events;
};

const hook = (opts: {
  root: string;
  session: string;
  call: Record<string, unknown>;
  activity?: TGitActivity;
  now?: number;
}) => {
  return EventHook.run({
    root: opts.root,
    input: wire({
      hookEventName: 'PostToolUse',
      sessionId: opts.session,
      cwd: opts.root,
      ...opts.call,
    }),
    env: { VULCAN_ACTOR: NAME },
    isOver: FlowState.isClosed,
    now: opts.now ?? T0 + 60_000,
    ...(opts.activity === undefined ? {} : { activity: opts.activity }),
  });
};

const context = (opts: { root: string; session: string }): string | undefined => {
  return PromptContext.build({
    root: opts.root,
    input: wire({ hookEventName: 'UserPromptSubmit', sessionId: opts.session, cwd: opts.root }),
    env: { VULCAN_ACTOR: NAME },
    isOver: FlowState.isClosed,
    now: T0 + 60_000,
  })?.hookSpecificOutput.additionalContext;
};

const commit = { toolName: 'Bash', toolInput: { command: 'git commit -m x' } };

const edit = { toolName: 'Edit', toolInput: {} };

/** More than 30 minutes after both flow lines. */
const LATE = T0 + 40 * 60_000;

const stop = (opts: { root: string; session: string }) => {
  return BoardStop.decide({
    root: opts.root,
    input: wire({ hookEventName: 'Stop', sessionId: opts.session, cwd: opts.root }),
    env: { VULCAN_ACTOR: NAME },
    isOver: FlowState.isClosed,
    now: LATE + 60_000,
  });
};

const guard = (opts: { root: string; session?: string; actor?: string }) => {
  return FlowGuard.inspect({
    root: opts.root,
    command: 'git commit -m x',
    cwd: opts.root,
    ...(opts.session === undefined ? {} : { sessionId: opts.session }),
    env: { VULCAN_ACTOR: opts.actor ?? NAME },
    isOver: FlowState.isOver,
    now: T0 + 60_000,
  });
};

describe('two sessions with one name, in parallel: a hook reads and writes its own flow only', () => {
  test('the prompt context shows each session its own flow, and a third session none', () => {
    const root = project();

    expect(context({ root, session: FIRST })).toContain(`flow ${OWN} `);
    expect(context({ root, session: FIRST })).not.toContain(OTHER);
    expect(context({ root, session: SECOND })).toContain(`flow ${OTHER} `);
    const third = context({ root, session: 'a-third-session' });

    expect(third).toContain('no flow found for this session');
    expect(third).not.toContain(OWN);
    expect(third).not.toContain(OTHER);
  });

  test('the Stop hold names the flow of the session that edited, never the newer one of the other', () => {
    const root = project();

    hook({ root, session: FIRST, call: edit, now: LATE });

    const held = stop({ root, session: FIRST });

    expect(held?.reason).toContain(OWN);
    expect(held?.reason).not.toContain(OTHER);
  });

  test('an edit of one session holds neither the other of the same name nor a third one', () => {
    const root = project();

    hook({ root, session: FIRST, call: edit, now: LATE });

    // The others stop first: a reminder given to one of them must not be what keeps the next quiet.
    expect(stop({ root, session: SECOND })).toBeUndefined();
    expect(stop({ root, session: 'a-third-session' })).toBeUndefined();
    expect(stop({ root, session: FIRST })?.reason).toContain(OWN);
  });

  test('a commit line goes to the flow of its session, and to none for a session with no flow', () => {
    const root = project();

    expect(hook({ root, session: FIRST, call: commit, activity: 'commit' })?.flowId).toBe(OWN);

    const unplaced = hook({ root, session: 'a-third-session', call: commit, activity: 'commit' });

    expect(unplaced?.type).toBe('commit');
    expect(unplaced?.flowId).toBeUndefined();
  });

  test('the commit guard counts only a flow this session wrote', () => {
    const root = project();

    expect(guard({ root, session: FIRST })).toEqual([]);
    expect(guard({ root, session: 'a-third-session' })[0]?.rule).toBe('V-P02-002');
  });

  test.each([undefined, ''])(
    'with no session id (%p) the commit guard alone falls back to the actor name',
    (session) => {
      const root = project();
      const bare = createProject({
        files: {
          '.agents/local/vulcan.manifest.json': JSON.stringify({
            project: { key: 'ACME' },
            events: { log: true },
          }),
        },
      });
      const call = { ...(session === undefined ? {} : { session }) };

      flowLine({ root: bare, flowId: OWN, at: T0 });
      expect(guard({ root: bare, ...call })).toEqual([]);
      expect(guard({ root, ...call })).toEqual([]);
      expect(guard({ root: bare, ...call, actor: 'another-name' })[0]?.rule).toBe('V-P02-002');
    },
  );

  test('with no session id the writing hooks still take no flow by name', () => {
    const root = project();
    const written = hook({ root, session: '', call: commit, activity: 'commit' });

    expect(written?.type).toBe('commit');
    expect(written?.flowId).toBeUndefined();

    const text = context({ root, session: '' });

    expect(text).toContain('no flow found for this session');
    expect(text).not.toContain(OWN);
    expect(text).not.toContain(OTHER);
  });

  test.each([undefined, ''])(
    'with no session id (%p) a flow line that has none is not taken for it',
    (session) => {
      const root = project();

      flowLine({ root, flowId: 'VULZ-ACME-3', at: T0 + 2000 });

      expect(
        FlowSteps.flowOf({
          events: log(root),
          cwd: root,
          ...(session === undefined ? {} : { session }),
          isOver: () => {
            return false;
          },
        }),
      ).toBeUndefined();
    },
  );
});
