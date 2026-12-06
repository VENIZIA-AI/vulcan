import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { FlowFold } from '../../events/fold/fold.ts';
import { BoardWork } from '../../board/ui/state/work.ts';
import { EventLog, EventStore, FlowState, FlowSteps, VulzLogger } from '../../events/index.ts';
import type { IEvent, TFlowState } from '../../events/index.ts';
import { FlowGuard } from '../../hooks/flow-guard.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { CLAUDE_GUARD_COMMAND, quiet } from '../helpers/claude-guard.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);
setDefaultTimeout(60_000);

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';
const ACTOR = 'a';
const ID = 'VULZ-ACME-1';
const DAY = 24 * 60 * 60 * 1000;

const project = (): string =>
  createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: true },
      }),
    },
  });
const linesOf = (root: string) => EventStore.readAll({ root }).events;
const run = (root: string, ...args: string[]) =>
  runCli({
    args,
    cwd: root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: ACTOR, CLAUDE_CODE_SESSION_ID: SESSION },
  });
const open = (root: string, ...more: string[]): string =>
  run(root, 'flow', 'add', '--title', 't', '--step', 'one', ...more).stdout.trim();

const append = (root: string, opts: Partial<IEvent> & { ago?: number; type?: IEvent['type'] }) => {
  const now = Date.now() - (opts.ago ?? 0);

  VulzLogger.commit({
    source: 'cli',
    root,
    events: [
      EventLog.build({
        type: opts.type ?? 'flow',
        summary: 't',
        actor: opts.actor ?? ACTOR,
        source: 'cli',
        flowId: opts.flowId ?? ID,
        session: opts.session ?? SESSION,
        now,
        ...(opts.said === undefined ? {} : { said: opts.said }),
        ...(opts.steps === undefined ? {} : { steps: opts.steps }),
      }),
    ],
  });
};

const stated = (state: TFlowState, at: number) => ({
  state,
  by: ACTOR,
  at: new Date(at).toISOString(),
});

/** The commands a message suggests, each as printed, with the placeholders filled. */
const suggested = (opts: { text: string; id: string }): string[][] =>
  [...opts.text.matchAll(/bun node_modules\/\.bin\/vulcan ([^\n]+)/g)].map(([, rest]) =>
    ((rest ?? '').replace(/ \(or [^)]*\)$/, '').match(/'[^']*'|<[^>]*>|\S+/g) ?? []).map((word) =>
      word
        .replace(/^'<[^>]*part[^>]*>'$/, 'one')
        .replace(/^<the id flow add prints>$/, opts.id)
        .replace(/^<flow id>$/, opts.id)
        .replace(/^<number>$/, '1')
        .replace(/^'<[^>]*>'$/, 'words')
        .replace(/^'|'$/g, ''),
    ),
  );

describe('every command a refusal suggests parses and works', () => {
  test.each([
    [['done']],
    [['ask']],
    [['--done', 'nothing like it']],
    [['--drop', 'zzz']],
    [['--after', 'VULZ-ACME-9']],
    [[]],
  ])('flow set %j', (args) => {
    const root = project();
    const id = open(root);

    open(root);

    const refused = run(root, 'flow', 'set', id, ...args);
    const commands = suggested({ text: refused.stderr, id });

    expect(refused.code).toBe(2);
    expect(commands.length).toBeGreaterThan(0);

    for (const command of commands) {
      const fresh = project();

      open(fresh);
      open(fresh);

      const result = run(fresh, ...command);

      expect(result.code, `${command.join(' ')}: ${result.stderr}`).toBe(0);
    }
  });

  test('a state where the id goes says to give the id first', () => {
    expect(run(project(), 'flow', 'set', 'doing').stderr).toContain('flow set <flow id> doing');
  });

  test('a flow with no flow line is not called missing, and the command that makes one works', () => {
    const root = project();

    append(root, { type: 'commit', flowId: 'VULZ-ACME-7' });

    for (const args of [
      ['flow', 'set', 'VULZ-ACME-7', 'doing'],
      ['event', 'add', '--type', 'needs-owner', '--flow', 'VULZ-ACME-7', '--summary', 'q'],
    ]) {
      const refused = run(root, ...args);
      const [make] = suggested({ text: refused.stderr, id: 'VULZ-ACME-7' });

      expect(refused.code).toBe(2);
      expect(refused.stderr).toContain('no flow line');
      expect(run(root, ...(make ?? [])).code).toBe(0);
    }
  });
});

describe('a statement holds', () => {
  test.each([
    ['done', 'doing'],
    ['doing', 'dropped'],
  ] as const)('%s stamped by a clock that is ahead gives way to a later %s', (first, then) => {
    const root = project();

    append(root, { said: stated(first, Date.now() + DAY) });
    expect(run(root, 'flow', 'set', ID, then).code).toBe(0);
    expect(FlowSteps.lastLine({ events: linesOf(root), flowId: ID })?.said?.state).toBe(then);
  });

  test('a change long after the statement still carries it', () => {
    const root = project();

    append(root, { ago: 5 * DAY, said: stated('waiting', Date.now() - 5 * DAY) });
    expect(run(root, 'flow', 'set', ID, '--next', 'x').code).toBe(0);
    expect(linesOf(root).at(-1)?.said?.state).toBe('waiting');
  });

  test('the newest statement wins whatever order the lines are in', () => {
    const newer = stated('done', 2000);
    const older = stated('doing', 1000);

    expect(FlowSteps.newestSaid({ lines: [{ said: newer }, { said: older }] })).toEqual(newer);
    expect(FlowSteps.newestSaid({ lines: [{ said: older }, { said: newer }] })).toEqual(newer);
  });

  test('a continued line repeats the statement unchanged', () => {
    const said = stated('waiting', 1000);
    const last = EventLog.build({ type: 'flow', summary: 't', actor: 'a', source: 'cli', said });

    expect(FlowSteps.continued({ last, steps: [], actor: 'b', source: 'cli' }).said).toEqual(said);
  });

  test.each([
    [{ state: 'running', by: 'a', at: new Date(0).toISOString() }],
    [{ state: 'done', by: 'a', at: 'yesterday' }],
    [{ state: 'done', at: new Date(0).toISOString() }],
  ])('a statement that is not one is read as none: %j', (said) => {
    const line = JSON.stringify({
      id: 'i',
      ts: new Date().toISOString(),
      actor: 'a',
      type: 'flow',
      summary: 's',
      source: 'cli',
      said,
    });

    expect(EventLog.parse({ line })).toBeDefined();
    expect(EventLog.parse({ line })?.said).toBeUndefined();
  });

  test('an older id and its new form are one flow, for the state and the guard', () => {
    const of = (flowId: string, state: TFlowState, now: number) =>
      EventLog.build({
        type: 'flow',
        summary: 't',
        actor: 'a',
        source: 'cli',
        flowId,
        said: stated(state, now),
        now,
      });
    // The newer statement is on the older form of the id: read apart, the flow would still be doing.
    const lines = [of(ID, 'doing', 1000), of('F-1', 'done', 2000)];

    expect(FlowSteps.lastLine({ events: lines, flowId: ID, key: 'ACME' })?.said?.state).toBe(
      'done',
    );
    expect(FlowState.isOver({ events: lines, flowId: 'F-1', key: 'ACME' })).toBe(true);
  });
});

describe('the final state after a change obeys the rules of the state', () => {
  test('a done flow takes no open step, and a flow that asks keeps its question', () => {
    const root = project();
    const id = open(root);

    run(root, 'flow', 'set', id, 'done', '--done', '1');
    expect(run(root, 'flow', 'set', id, '--step', 'two').code).toBe(2);
    run(root, 'flow', 'set', id, 'ask', '--next', 'q');
    expect(run(root, 'flow', 'set', id, '--next', '').code).toBe(2);
    expect(run(root, 'flow', 'set', id, 'ask', '--next', '\x07').code).toBe(2);
  });

  test('a thirteenth app is refused, and the same app with spaces is one', () => {
    const root = project();
    const id = open(root, ...Array.from({ length: 12 }, (_, at) => ['--app', `app${at}`]).flat());
    const count = linesOf(root).length;

    expect(run(root, 'flow', 'set', id, '--app', 'one-more').stderr).toContain('at most 12');
    expect(linesOf(root)).toHaveLength(count);
    expect(run(root, 'flow', 'set', id, '--app', ' app0 ').code).toBe(0);
    expect(linesOf(root)).toHaveLength(count);
  });

  test('help shows a repeated flag as the parser takes it', () => {
    const help = run(project(), 'help', 'flow').stdout.replace(/\s+/g, ' ');

    for (const flag of [
      '--done <number>',
      '--open <number>',
      '--drop <number>',
      '--step <text>',
      '--check <text>',
      '--app <name>',
    ]) {
      expect(help).toContain(`[${flag}]...`);
    }
  });
});

describe('the page', () => {
  test('a flow just stated done is in the done group, however quiet it was', () => {
    const now = Date.now();
    const commit = EventLog.build({
      type: 'commit',
      summary: 'c',
      actor: 'a',
      source: 'cli',
      flowId: ID,
      now: now - 18 * DAY,
    });
    const [read] = FlowFold.fold({
      events: FlowFold.fromLog({ events: [commit] }).events,
      owner: 'o',
    }).flows;

    if (read === undefined) {
      throw new Error('no flow');
    }

    const flow = { ...read, state: 'done' as const, closed: true, said: stated('done', now) };
    const [first] = flow.events;
    const views =
      first === undefined
        ? []
        : [{ flow, holder: 'a', evs: flow.events, last: first, noWork: false, newCount: 0 }];
    const filter = { agent: null, repo: null, state: null, staleOnly: false };

    expect(BoardWork.listOf({ views, filter, now })).toHaveLength(1);
  });
});

describe('a text the log would have to cut is refused', () => {
  test.each([
    ['--next', 200],
    ['--step', 200],
    ['--app', 40],
  ])(
    '%s within %p characters that grows when its secret is replaced writes nothing',
    (flag, max) => {
      const root = project();
      const id = open(root);
      const count = linesOf(root).length;
      const tail = ' pw=ab';
      const text = `${'x'.repeat(max - tail.length)}${tail}`;

      expect(run(root, 'flow', 'set', id, flag, text).code).toBe(2);
      expect(run(root, 'flow', 'add', '--title', 't', flag, text).code).toBe(2);
      expect(linesOf(root)).toHaveLength(count);
    },
  );
});

describe('the page words of a flow', () => {
  const NOW = Date.now();

  const flowOf = (lines: IEvent[]) => {
    const [flow] = FlowFold.fold({
      events: FlowFold.fromLog({ events: lines }).events,
      owner: 'o',
    }).flows;

    if (flow === undefined) {
      throw new Error('no flow');
    }

    return flow;
  };

  const line = (opts: { state: TFlowState; steps?: IEvent['steps'] }) =>
    EventLog.build({
      type: 'flow',
      summary: 't',
      actor: 'a',
      source: 'cli',
      flowId: ID,
      said: stated(opts.state, NOW - 60_000),
      ...(opts.steps === undefined ? {} : { steps: opts.steps }),
    });

  test('the current step is the first open one; who stated the state and how long ago', () => {
    const flow = flowOf([
      line({
        state: 'doing',
        steps: [
          { text: 'one', done: true },
          { text: 'two', done: false },
        ],
      }),
    ]);

    expect(BoardWork.stepOf({ flow })).toEqual({ at: 2, text: '2/2: two' });
    expect(BoardWork.saidNote({ flow, now: NOW, t: (key) => key })).toBe('a · 1 phút');
  });

  test('a dropped flow is listed only when the state filter asks for it', () => {
    const flow = flowOf([line({ state: 'dropped' })]);
    const [last] = flow.events;
    const views =
      last === undefined
        ? []
        : [{ flow, holder: 'a', evs: flow.events, last, noWork: false, newCount: 0 }];
    const listed = (state: string | null) =>
      BoardWork.listOf({
        views,
        filter: { agent: null, repo: null, state, staleOnly: false },
        now: NOW,
      }).length;

    expect([listed(null), listed('dropped')]).toEqual([0, 1]);
  });
});

describe('V-P-13: what the guard script and the message do', () => {
  const guard = (root: string): string =>
    quiet({
      stdout: SpawnUtility.spawnSyncBounded({
        cmd: CLAUDE_GUARD_COMMAND,
        cwd: root,
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, VULCAN_ACTOR: ACTOR },
        stdin: new TextEncoder().encode(
          JSON.stringify(
            wire({
              hookEventName: 'PreToolUse',
              toolName: 'Bash',
              sessionId: SESSION,
              cwd: root,
              toolInput: { command: 'git commit -m x' },
            }),
          ),
        ),
        stdout: 'pipe',
        stderr: 'pipe',
      }).stdout.toString(),
    });

  test.each(['todo', 'waiting'] as const)(
    'the script refuses a commit on a %s flow, which is not closed',
    (state) => {
      const root = project();

      append(root, { ago: 1000, said: stated(state, Date.now() - 1000) });
      expect(guard(root)).toContain('V-P-13');
      expect(guard(root)).toContain(`flow set ${ID} doing`);
    },
  );

  const fixOf = (root: string, sessionId?: string) =>
    FlowGuard.inspect({
      root,
      command: 'git commit -m x',
      cwd: root,
      ...(sessionId === undefined ? {} : { sessionId }),
      env: { VULCAN_ACTOR: ACTOR },
      isOver: FlowState.isOver,
    })[0]?.fix;

  test('without a session id no flow is named, whoever has the name', () => {
    const root = project();

    append(root, { said: stated('todo', Date.now()), session: 'another' });
    expect(fixOf(root)).toContain('flow set <id> doing');
  });

  test.each(['done', 'dropped'] as const)(
    'a %s flow is not offered as a ready command',
    (state) => {
      const root = project();

      append(root, { said: stated(state, Date.now()) });
      expect(fixOf(root, SESSION)).toContain('flow set <id> doing');
    },
  );

  test('an id that is not well formed is never put into the command', () => {
    const root = project();

    // A line the facade would refuse, as a damaged or an older writer could have left it.
    using store = EventStore.open({ root });

    store.append({
      project: 'ACME',
      events: [
        EventLog.build({
          type: 'flow',
          summary: 't',
          actor: ACTOR,
          source: 'cli',
          flowId: 'x; rm -rf y',
          session: SESSION,
          said: stated('todo', Date.now()),
        }),
      ],
    });
    expect(fixOf(root, SESSION)).toContain('flow set <id> doing');
  });
});
