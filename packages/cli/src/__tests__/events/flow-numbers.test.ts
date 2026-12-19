import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { statedFlows } from '../helpers/stated-flows.helper.ts';
import {
  EventLog,
  EventStore,
  FlowSet,
  FlowState,
  PromptContext,
  VulzLogger,
} from '../../events/index.ts';
import type { IEvent, IEventItem } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

setDefaultTimeout(30_000);

const A = 'VULZ-ACME-1';

const B = 'VULZ-ACME-2';

const SESSION = 'abcdef12-3456-7890-abcd-ef1234567890';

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

const linesOf = (root: string) => {
  return EventStore.readAll({ root }).events;
};

const run = (root: string, ...args: string[]) => {
  return runCli({
    args,
    cwd: root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'a', CLAUDE_CODE_SESSION_ID: SESSION },
  });
};

const set = (root: string, ...args: string[]) => {
  return run(root, 'flow', 'set', A, ...args);
};

const lastOf = (root: string): IEvent | undefined => {
  return linesOf(root).findLast((line) => {
    return line.type === 'flow';
  });
};

const shortOf = (items: IEventItem[] | undefined) => {
  return (items ?? []).map(({ n, text, done }) => {
    return `${n} ${text}${done ? ' done' : ''}`;
  });
};

const made = (): string => {
  const root = project();

  run(root, 'flow', 'add', '--title', 'T', '--step', 'Token', '--step', 'Tests', '--check', 'Ok');

  return root;
};

/** A flow line as an earlier release wrote it: no numbers. */
const old = (root: string, opts: Record<string, unknown> = {}): void => {
  EventStore.open({ root }).close();

  const ts = new Date(Date.now() - 60_000).toISOString();
  const db = new Database(EventStore.fileOf({ root }));

  db.prepare('INSERT INTO event (line) VALUES (?)').run(
    JSON.stringify({
      id: 'old-line',
      ts,
      actor: 'a',
      type: 'flow',
      summary: 'T',
      source: 'cli',
      project: 'ACME',
      flowId: A,
      session: SESSION,
      steps: [
        { text: 'Token', done: true },
        { text: 'Tests', done: false },
      ],
      checks: [{ text: 'Ok', done: false }],
      said: { state: 'doing', by: 'a', at: ts },
      ...opts,
    }),
  );
  db.close();
};

const pageItems = (root: string) => {
  const [flow] = statedFlows({ root, since: Date.now() - 86_400_000 });

  return [...shortOf(flow?.steps), ...shortOf(flow?.checks)];
};

describe('numbers of steps and checks', () => {
  test('flow add numbers steps and checks in one sequence and prints them', () => {
    const root = project();
    const result = run(root, 'flow', 'add', '--title', 'T', '--step', 's', '--check', 'c');

    expect(result.stderr).toContain('1 s, 2 c');
    expect(result.stdout.trim()).toBe(A);
    expect(lastOf(root)).toMatchObject({ used: 2, steps: [{ n: 1 }], checks: [{ n: 2 }] });
  });

  test('a new item takes the next number, and a removed one is never given again', () => {
    const root = made();

    expect(set(root, '--drop', '3').code).toBe(0);
    expect(set(root, '--drop', '2').code).toBe(0);

    const result = set(root, '--step', 'Docs');

    expect(result.stderr).toContain('added: step 4 Docs');
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token', '4 Docs']);
    expect(lastOf(root)?.used).toBe(4);
  });

  test('--done, --open and --drop name an item by its number or its full id', () => {
    const root = made();

    expect(set(root, '--done', '1', '--done', `${A}.3`).code).toBe(0);
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token done', '2 Tests']);
    expect(shortOf(lastOf(root)?.checks)).toEqual(['3 Ok done']);

    const opened = set(root, '--open', 'F-1.1');

    expect(opened.stderr).toContain('opened again: step 1 Token');
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token', '2 Tests']);
    expect(set(root, '--drop', '2').stderr).toContain('removed: step 2 Tests');
    expect(lastOf(root)?.removed).toEqual(['Tests']);
  });

  test('two items may hold one text', () => {
    const root = made();

    expect(set(root, '--step', 'Token', '--check', 'Token').code).toBe(0);
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token', '2 Tests', '4 Token']);
  });

  test.each([
    ['0'],
    ['-1'],
    ['1.5'],
    ['01'],
    ['9'],
    ['Token'],
    [''],
    [`${B}.1`],
    ['99999999999999999999'],
  ])('%j is refused, nothing is written, and the numbers are listed', (value) => {
    const root = made();
    const count = linesOf(root).length;
    const result = set(root, 'doing', '--done', value);

    expect(result.code).toBe(2);
    expect(linesOf(root)).toHaveLength(count);
    expect(result.stderr).toMatch(value === '' ? /--done/ : /1 Token, 2 Tests, 3 Ok/);
  });

  test('a removed number is refused after it, and done lists the open numbers with a command that runs', () => {
    const root = made();

    expect(set(root, '--drop', '2', '--done', '2').code).toBe(2);

    const refused = set(root, 'done');

    expect(refused.stderr).toContain('1 Token, 2 Tests');
    expect(refused.stderr).toContain(`flow set ${A} done --done <number>`);
    expect(set(root, 'done', '--done', '1', '--drop', '2').code).toBe(0);
  });
});

describe('lines of an earlier release', () => {
  test('are numbered by place, the same in StatedLines, the command line and the reminder', () => {
    const root = project();

    old(root);
    expect(pageItems(root)).toEqual(['1 Token done', '2 Tests', '3 Ok']);
    expect(set(root, '--done', '9').stderr).toContain('1 Token (done), 2 Tests, 3 Ok');

    const reminder = PromptContext.build({
      root,
      input: wire({ sessionId: SESSION, cwd: root, hookEventName: 'UserPromptSubmit' }),
      env: { VULCAN_ACTOR: 'a' },
      isOver: FlowState.isClosed,
    })?.hookSpecificOutput.additionalContext;

    expect(reminder).toContain('step 2 (2/2): Tests');
    expect(reminder).toContain('--done <number>');
  });

  test('the first new line stores the numbers shown, also when it removes and adds', () => {
    const root = project();

    old(root);
    expect(set(root, '--drop', '3', '--step', 'Docs').code).toBe(0);
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token done', '2 Tests', '4 Docs']);
    expect(lastOf(root)?.used).toBe(4);
  });

  test('a command that changes nothing writes nothing', () => {
    const root = project();

    old(root);

    const count = linesOf(root).length;

    expect(set(root, '--done', '1').code).toBe(0);
    expect(linesOf(root)).toHaveLength(count);
  });

  test.each([[undefined], [1], ['9'], [-3], [1e30]])(
    'with used %j the next number is still above every number a line carries',
    (used) => {
      const root = project();

      old(root, {
        steps: [{ text: 's', done: false, n: 7 }],
        checks: [],
        ...(used === undefined ? {} : { used }),
      });
      set(root, '--step', 'Next');
      expect(lastOf(root)?.used).toBe(8);
    },
  );

  test('an earlier release that drops the numbers does not free the ones an older line used', () => {
    const root = made();

    set(root, '--step', 'Docs');
    VulzLogger.commit({
      source: 'cli',
      root,
      events: [
        EventLog.build({
          type: 'flow',
          summary: 'T',
          actor: 'old',
          source: 'cli',
          flowId: A,
          steps: [{ text: 'Token', done: false }],
        }),
      ],
    });
    set(root, '--step', 'More');
    expect(shortOf(lastOf(root)?.steps)).toEqual(['1 Token', '5 More']);
  });

  test('numbers that repeat or are partly missing give way to the places', () => {
    const root = project();

    old(root, {
      steps: [
        { text: 'a', done: false, n: 2 },
        { text: 'b', done: false, n: 2 },
      ],
      checks: [{ text: 'c', done: false }],
    });
    expect(pageItems(root)).toEqual(['1 a', '2 b', '3 c']);
  });

  test('no number is left after the highest one', () => {
    const root = project();

    old(root, { used: 999_999_999 });

    const result = set(root, '--step', 'x');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('no number left');
  });
});

describe('two changes of one flow at once', () => {
  const line = (id: string, ms: number, flowId = A): IEvent => {
    return {
      ...EventLog.build({ type: 'flow', summary: 's', actor: 'a', source: 'cli', flowId, now: ms }),
      id,
    };
  };

  const NOW = Date.now();
  const mine = line('mine', NOW);

  test.each([
    ['a line made without this one', [line('x', NOW - 1)], true],
    ['one of the same moment, under the older id', [line('x', NOW, 'F-1')], true],
    [
      'a later line the writer had not read, which may have seen this one',
      [line('x', NOW + 1)],
      true,
    ],
    ['a line of another flow', [line('x', NOW - 1, B)], false],
    ['nothing else', [], false],
  ])('%s', (_name, others, expected) => {
    const before = [line('first', NOW - 100)];

    expect(
      FlowSet.overlapped({
        before,
        after: [...before, ...others, mine],
        event: mine,
        key: 'ACME',
      }),
    ).toBe(expected);
  });

  test('a line the writer had read is none', () => {
    const before = [line('seen', NOW - 1)];

    expect(FlowSet.overlapped({ before, after: [...before, mine], event: mine, key: 'ACME' })).toBe(
      false,
    );
  });
});

describe('a branch that names a flow the log does not have', () => {
  test('writes the line under no flow and says so', () => {
    const root = made();

    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/feature/VULZ-ACME-77-x\n');

    const result = run(root, 'event', 'add', '--type', 'deploy', '--summary', 's');

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('VULZ-ACME-77');
    expect(linesOf(root).at(-1)?.flowId).toBeUndefined();
  });

  test('a branch that names a known flow still places the line', () => {
    const root = made();

    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, '.git/HEAD'), `ref: refs/heads/feature/${A}-x\n`);
    run(root, 'event', 'add', '--type', 'deploy', '--summary', 's');
    expect(linesOf(root).at(-1)?.flowId).toBe(A);
  });
});
