import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { SpawnUtility } from '@venizia/dev-configs/testing';
import { join } from 'node:path';
import { EventHook, EventLog, EventStore, FlowState, VulzLogger } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';
// Each test starts a few `vulcan` processes: on a loaded runner five seconds is not enough, and the CLI path is what is under test.
setDefaultTimeout(30_000);

const project = (opts: { log?: boolean } = {}): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: 'ACME' },
        events: { log: opts.log ?? true },
      }),
    },
  });
};

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const cli = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['event', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1', CLAUDE_CODE_SESSION_ID: SESSION },
  });
};

const flow = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['flow', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1', CLAUDE_CODE_SESSION_ID: SESSION },
  });
};

const open = (root: string): string => {
  const id = cli({
    root,
    args: [
      'add',
      '--type',
      'flow',
      '--title',
      'Sign in',
      '--why',
      'Users cannot sign in',
      '--context',
      'Half done',
      '--next',
      'review',
      '--due',
      '2026-12-01',
      '--step',
      'Token',
      '--step',
      'Refresh',
      '--check',
      'Signs in',
      '--app',
      'web',
      '--ref',
      'TRK-9',
    ],
  }).stdout.trim();

  flow({ root, args: ['set', id, '--done', '1'] });

  return id;
};

describe('vulcan flow set: what it does not name stays', () => {
  const set = (root: string, ...args: string[]) => {
    return flow({ root, args: ['set', ...args] });
  };

  test('changes one step and keeps every other field of the flow line', () => {
    const root = project();
    const id = open(root);

    expect(set(root, id, '--done', '2').code).toBe(0);

    const last = linesOf(root).at(-1);

    expect(last?.type).toBe('flow');
    expect(last?.summary).toBe('Sign in');
    expect(last?.flowId).toBe(id);
    expect(last?.steps).toEqual([
      { text: 'Token', done: true, n: 1 },
      { text: 'Refresh', done: true, n: 2 },
    ]);
    expect(last?.why).toBe('Users cannot sign in');
    expect(last?.context).toBe('Half done');
    expect(last?.next).toBe('review');
    expect(last?.due).toBe('2026-12-01');
    expect(last?.checks).toEqual([{ text: 'Signs in', done: false, n: 3 }]);
    expect(last?.apps).toEqual(['web']);
    expect(last?.ref).toBe('TRK-9');
  });

  test('--next alone is a line, and the steps stay', () => {
    const root = project();
    const id = open(root);

    expect(set(root, id, '--next', 'merge it').code).toBe(0);
    expect(linesOf(root).at(-1)?.next).toBe('merge it');
    expect(linesOf(root).at(-1)?.steps).toHaveLength(2);
  });

  test('a change that changes nothing writes nothing and prints the line that says it', () => {
    const root = project();
    const id = open(root);
    const before = linesOf(root).length;
    const result = set(root, id, '--done', '1');

    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe(linesOf(root).at(-1)?.id as string);
    expect(linesOf(root)).toHaveLength(before);
    expect(set(root, id, '--next', 'review').code).toBe(0);
    expect(linesOf(root)).toHaveLength(before);
  });

  test('a 31st step is refused, not cut', () => {
    const root = project();
    const id = open(root);
    const more = Array.from({ length: 28 }, (_, at) => {
      return ['--step', `s${at}`];
    }).flat();
    const full = set(root, id, ...more);
    const many = set(root, id, '--step', 'one too many');

    expect(full.code, full.stderr).toBe(0);
    expect(many.code).toBe(2);
    expect(many.stderr).toContain('at most 30 steps, got 31');
    expect(linesOf(root).at(-1)?.steps).toHaveLength(30);
  });

  test('--json is refused, and nothing is written', () => {
    const root = project();
    const id = open(root);
    const before = linesOf(root).length;

    expect(set(root, id, '--done', '2', '--json').code).toBe(2);
    expect(linesOf(root)).toHaveLength(before);
  });

  test('a flow with no flow line is refused', () => {
    const root = project();

    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'commit',
          summary: 'x',
          actor: 'a',
          source: 'cli',
          flowId: 'VULZ-ACME-7',
        }),
      ],
    });

    const bare = set(root, 'VULZ-ACME-7', '--done', 'a');

    expect(bare.code).toBe(2);
    expect(bare.stderr).toContain('VULZ-ACME-7');
    expect(linesOf(root)).toHaveLength(1);
  });
});

describe('the removed flow step', () => {
  test.each([
    [['step', '--flow', 'VULZ-ACME-1']],
    [['step', '--flow', 'VULZ-ACME-1', '--done', 'a', '--todo', 'b']],
    [['step', '--flow', 'VULZ-ACME-1', '--done', '']],
    [['step', '--flow', 'VULZ-ACME-1', '--done', 'a', '--title', 'x']],
    [['step', '--flow', 'VULZ-ACME-1', '--step', 'a']],
  ])('%j is refused and names flow set', (args) => {
    const root = project();
    const result = cli({ root, args });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('flow set');
    expect(linesOf(root)).toHaveLength(0);
  });
});

describe('the flow a hook writes a commit on', () => {
  const call = (opts: { root: string; extra?: Record<string, unknown>; now?: number }) => {
    return EventHook.run({
      root: opts.root,
      input: wire({
        hookEventName: 'PostToolUse',
        toolName: 'Bash',
        sessionId: SESSION,
        cwd: opts.root,
        toolInput: { command: 'git commit -m x' },
        ...opts.extra,
      }),
      env: { VULCAN_ACTOR: 'pnt-vulcan-1' },
      activity: 'commit',
      isOver: FlowState.isClosed,
      ...(opts.now === undefined ? {} : { now: opts.now }),
    });
  };

  test('the flow of the branch is used by any session, and a flow that is over is not written', () => {
    const root = project();
    const id = open(root);
    const other = { sessionId: 'another-session' };
    const unplaced = call({ root, extra: other });

    expect(unplaced?.type).toBe('commit');
    expect(unplaced?.flowId).toBeUndefined();

    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/feature/${id}-sign-in\n`);
    expect(call({ root, extra: other })?.flowId).toBe(id);

    flow({ root, args: ['set', id, 'dropped'] });
    expect(call({ root, extra: other })).toBeUndefined();
    expect(call({ root })).toBeUndefined();
  });

  test('a flow this session opened that is over is skipped, and the search takes the one before it open', () => {
    const root = project();
    const first = open(root);
    const second = open(root);

    flow({ root, args: ['set', second, 'dropped'] });

    expect(call({ root })?.flowId).toBe(first);
  });

  test('the window is three days: an older flow line is not found, for the session', () => {
    const day = 24 * 60 * 60 * 1000;
    const fresh = project();
    const stale = project();
    const id = open(fresh);

    open(stale);
    expect(call({ root: fresh, now: Date.now() + 2 * day })?.flowId).toBe(id);

    const late = call({ root: stale, now: Date.now() + 4 * day });

    expect(late?.type).toBe('commit');
    expect(late?.flowId).toBeUndefined();
  });

  test('an actor that is not known, a log that is off, no flow and malformed task lists write nothing and never throw', () => {
    const none = project();
    const off = project({ log: false });
    const unknown = project();

    const todos = (root: string, list: unknown[]) => {
      return call({ root, extra: { toolName: 'TodoWrite', toolInput: { todos: list } } });
    };

    open(off);
    open(unknown);

    const before = linesOf(unknown).length;

    expect(call({ root: none })?.flowId).toBeUndefined();
    expect(call({ root: off })).toBeUndefined();
    expect(todos(none, [{ content: 'a', status: 'pending' }])).toBeUndefined();
    expect(todos(off, [{ content: 'a', status: 'pending' }])).toBeUndefined();
    expect(
      EventHook.run({
        root: unknown,
        input: wire({
          hookEventName: 'PostToolUse',
          toolName: 'TodoWrite',
          toolInput: { todos: [{ content: 'a' }] },
        }),
        env: {},
        isOver: FlowState.isClosed,
      }),
    ).toBeUndefined();
    expect(todos(unknown, ['x', 4, null, { content: 7 }])).toBeUndefined();
    expect(linesOf(unknown)).toHaveLength(before);
  });

  test('a step text with a secret is redacted like every text of the log', () => {
    const root = project();
    const id = open(root);
    const result = flow({ root, args: ['set', id, '--step', 'use password=hunter2hunter2 here'] });
    const steps = linesOf(root).at(-1)?.steps;

    expect(result.code, result.stderr).toBe(0);
    expect(steps).toHaveLength(3);
    expect(steps?.at(-1)?.text).toStartWith('use password=');
    expect(JSON.stringify(linesOf(root))).not.toContain('hunter2');
  });
});

describe('the hook script with a task list', () => {
  test('the script writes nothing for it and prints nothing', () => {
    const root = project();

    open(root);

    const before = linesOf(root).length;
    const child = SpawnUtility.spawnSyncBounded({
      cmd: [process.execPath, join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'event.ts')],
      cwd: root,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root, VULCAN_ACTOR: 'pnt-vulcan-1' },
      stdin: new TextEncoder().encode(
        JSON.stringify(
          wire({
            hookEventName: 'PostToolUse',
            toolName: 'TodoWrite',
            sessionId: SESSION,
            cwd: root,
            toolInput: { todos: [{ content: 'From the script', status: 'completed' }] },
          }),
        ),
      ),
      stdout: 'pipe',
      stderr: 'pipe',
    });

    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toBe('');
    expect(linesOf(root)).toHaveLength(before);
  });
});

describe('vulcan flow set with several steps', () => {
  const set = (root: string, ...args: string[]) => {
    return flow({ root, args: ['set', ...args] });
  };

  test('several changes are one line; a new text is added', () => {
    const root = project();
    const id = open(root);
    const before = linesOf(root).length;
    const result = set(root, id, '--step', 'Docs', '--done', '2', '--done', '4');

    expect(result.code, result.stderr).toBe(0);
    expect(linesOf(root)).toHaveLength(before + 1);
    expect(linesOf(root).at(-1)?.steps).toEqual([
      { text: 'Token', done: true, n: 1 },
      { text: 'Refresh', done: true, n: 2 },
      { text: 'Docs', done: true, n: 4 },
    ]);
  });

  test('--step with the text of a done step adds another one and opens nothing', () => {
    const root = project();
    const id = open(root);

    set(root, id, '--step', 'Token', '--step', 'Docs');

    expect(
      linesOf(root)
        .at(-1)
        ?.steps?.map((step) => {
          return step.done;
        }),
    ).toEqual([true, false, false, false]);
  });

  test('one bad text refuses the whole call', () => {
    const root = project();
    const id = open(root);
    const before = linesOf(root).length;
    const result = set(root, id, '--done', '2', '--step', '');

    expect(result.code).toBe(2);
    expect(linesOf(root)).toHaveLength(before);
  });

  test('the same number twice marks its step once', () => {
    const root = project();
    const id = open(root);

    set(root, id, '--step', 'Docs', '--done', '4', '--done', '4');

    expect(
      linesOf(root)
        .at(-1)
        ?.steps?.map((step) => {
          return step.text;
        }),
    ).toEqual(['Token', 'Refresh', 'Docs']);
  });

  test('a refusal names the value that was refused', () => {
    const root = project();
    const id = open(root);
    const result = set(root, id, '--done', '2', '--done', '99');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('--done 99');
  });

  test('flow add still refuses a repeated --done', () => {
    const root = project();

    expect(
      cli({ root, args: ['add', '--type', 'flow', '--title', 'X', '--done', 'a', '--done', 'b'] })
        .code,
    ).toBe(2);
  });
});

describe('a flow keeps the steps it does not name', () => {
  const set = (root: string, ...args: string[]) => {
    return flow({ root, args: ['set', ...args] });
  };

  const FIVE = ['One', 'Two', 'Three', 'Four', 'Five'];

  const openFive = (root: string): string => {
    const id = cli({
      root,
      args: [
        'add',
        '--type',
        'flow',
        '--title',
        'Sign in',
        ...FIVE.flatMap((s) => {
          return ['--step', s];
        }),
      ],
    }).stdout.trim();

    set(root, id, '--done', '1', '--done', '2');

    return id;
  };

  /** A flow line the command no longer makes: written to the log as it is. */
  const append = (opts: { root: string; id: string; title: string; steps?: string[] }): void => {
    // Two lines of one millisecond have no order a reader can rely on.
    Bun.sleepSync(2);
    VulzLogger.commit({
      source: 'cli',
      root: opts.root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: opts.title,
          actor: 'pnt-vulcan-1',
          source: 'cli',
          flowId: opts.id,
          ...(opts.steps === undefined
            ? {}
            : {
                steps: opts.steps.map((text) => {
                  return { text, done: false };
                }),
              }),
        }),
      ],
    });
  };

  const stepsOf = (root: string): string[] | undefined => {
    return linesOf(root)
      .filter((line) => {
        return line.type === 'flow';
      })
      .at(-1)
      ?.steps?.map((step) => {
        return step.text;
      });
  };

  test('--step with a new text appends it after five steps and keeps the rest in order', () => {
    const root = project();
    const id = openFive(root);

    set(root, id, '--step', 'Six');

    expect(stepsOf(root)).toEqual([...FIVE, 'Six']);
  });

  test('a new step set done by its number is appended done, and --open opens an old one', () => {
    const root = project();
    const id = openFive(root);

    set(root, id, '--step', 'Six', '--done', '6');
    set(root, id, '--open', '1');

    const last = linesOf(root)
      .filter((line) => {
        return line.type === 'flow';
      })
      .at(-1);

    expect(last?.steps).toEqual([
      { text: 'One', done: false, n: 1 },
      { text: 'Two', done: true, n: 2 },
      { text: 'Three', done: false, n: 3 },
      { text: 'Four', done: false, n: 4 },
      { text: 'Five', done: false, n: 5 },
      { text: 'Six', done: true, n: 6 },
    ]);
  });

  test('two title-only flow lines after five steps leave the list alone, and a step then makes six', () => {
    const root = project();
    const id = openFive(root);

    append({ root, id, title: 'Sign in again' });
    append({ root, id, title: 'Sign in once more' });
    set(root, id, '--step', 'Six');

    const last = linesOf(root)
      .filter((line) => {
        return line.type === 'flow';
      })
      .at(-1);

    expect(last?.summary).toBe('Sign in once more');
    expect(
      last?.steps?.map((step) => {
        return step.text;
      }),
    ).toEqual([...FIVE, 'Six']);
    expect(
      last?.steps?.slice(0, 2).map((step) => {
        return step.done;
      }),
    ).toEqual([true, true]);
  });

  test('a flow line that carries steps replaces the list, and a title-only line after it keeps that list', () => {
    const root = project();
    const id = openFive(root);

    append({ root, id, title: 'Sign in', steps: ['Only'] });
    append({ root, id, title: 'Sign in v2' });
    set(root, id, '--step', 'Next');

    expect(stepsOf(root)).toEqual(['Only', 'Next']);
  });
});
