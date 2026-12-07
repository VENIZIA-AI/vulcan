import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventConstants, EventTypes } from '../../events/common/index.ts';
import { FlowAliases } from '../../events/flow-aliases.ts';
import { FlowId } from '../../events/flow-id.ts';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import { EventLog, EventStore } from '../../events/index.ts';
import { ParentSender } from '../../transports/parent-sender.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);
setDefaultTimeout(30_000);

const KEY = 'ACME';
const TEMP = 'VULZ-ACME-TABCDEFGH';
const REAL = 'VULZ-ACME-7';
const DAY = 86_400_000;

const project = (): string =>
  createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: KEY },
        events: { log: true },
      }),
    },
  });

const run = (opts: { root: string; args: string[] }) =>
  runCli({
    args: opts.args,
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'dev-a-1' },
  });

const flowLine = (opts: { flowId: string; title: string; at?: number }) =>
  EventLog.build({
    type: EventTypes.FLOW,
    summary: opts.title,
    actor: 'dev-a-1',
    source: 'cli',
    flowId: opts.flowId,
    ...(opts.at === undefined ? {} : { now: opts.at }),
  });

const write = (opts: { root: string; events: ReturnType<typeof flowLine>[] }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({ project: KEY, events: opts.events });
};

const alias = (opts: { root: string; from: string; to: string }) => {
  using store = EventStore.open({ root: opts.root });

  return store.flowAlias({ project: KEY, from: opts.from, to: opts.to });
};

const flowsOf = (root: string): (string | undefined)[] =>
  EventStore.readAll({ root })
    .events.filter((event) => event.type === EventTypes.FLOW)
    .map((event) => event.flowId);

describe('the temporary flow id', () => {
  test('is VULZ-<key>-T and eight of A-Z2-7; no other new shape is a flow id', () => {
    using store = EventStore.open({ root: project() });
    const made = store.flowTemp({ project: KEY });

    expect(made).toMatch(/^VULZ-ACME-T[A-Z2-7]{8}$/);
    expect(EventConstants.FLOW_EXACT.test(made)).toBe(true);
    expect(EventConstants.FLOW_NUMBERED.test(made)).toBe(false);

    for (const other of [
      'VULZ-ACME-TABCDEFG',
      'VULZ-ACME-TABCDEFGHI',
      'VULZ-ACME-Tabcdefgh',
      'VULZ-ACME-TABCDEFG0',
      'VULZ-ACME-TABCDEFG1',
      'VULZ-ACME-TABCDEFG8',
      'VULZ-ACME-ABCDEFGHI',
      'VULZ-ACME-12T',
      'F-TABCDEFGH',
    ]) {
      expect(EventConstants.FLOW_EXACT.test(other), other).toBe(false);
    }
  });

  test('no vulcan command makes one: flow add gives a number', () => {
    const root = project();
    const added = run({ root, args: ['flow', 'add', '--title', 'Sign in'] });

    expect(added.stdout.trim()).toMatch(/\bVULZ-ACME-\d+$/);
  });
});

describe('an alias', () => {
  test('puts the lines of the old id under the new one, in flowId and in the queue, and keeps the stored lines', () => {
    const root = project();

    write({
      root,
      events: [
        flowLine({ flowId: TEMP, title: 'one' }),
        EventLog.build({
          type: EventTypes.QUEUE,
          summary: 'order',
          actor: 'dev-a-1',
          source: 'cli',
          queue: [TEMP, 'VULZ-ACME-1'],
        }),
      ],
    });

    expect(alias({ root, from: TEMP, to: REAL })).toBe('done');
    expect(flowsOf(root)).toEqual([REAL]);
    expect(
      EventStore.readAll({ root }).events.find((event) => event.queue !== undefined)?.queue,
    ).toEqual([REAL, 'VULZ-ACME-1']);

    const db = new Database(join(root, '.agents/local/vulz.db'), { readonly: true });

    expect(
      db
        .query<{ n: number }, [string]>('SELECT count(*) AS n FROM event WHERE flow_id = ?')
        .get(TEMP)?.n,
    ).toBe(2);
    db.close();
  });

  test('is done once, never onto a flow that is already there, and the counter goes past the new number', () => {
    const root = project();

    expect(alias({ root, from: TEMP, to: REAL })).toBe('done');
    expect(alias({ root, from: TEMP, to: REAL })).toBe('known');
    expect(alias({ root, from: TEMP, to: 'VULZ-ACME-9' })).toBe('taken');
    expect(alias({ root, from: 'VULZ-ACME-TBBBBBBBB', to: REAL })).toBe('taken');
    expect(FlowId.next({ root, key: KEY })).toBe('VULZ-ACME-8');
    expect(() => alias({ root, from: TEMP, to: 'VULZ-OTHER-1' })).toThrow('not an alias');
  });

  test('onto a number only the lines know is refused', () => {
    const root = project();

    write({ root, events: [flowLine({ flowId: 'VULZ-ACME-9', title: 'relayed' })] });

    expect(alias({ root, from: TEMP, to: 'VULZ-ACME-9' })).toBe('taken');
  });

  test('before the first number does not stop the counter being seeded from the day files', () => {
    const root = project();

    mkdirSync(join(root, '.agents/local/events'), { recursive: true });
    writeFileSync(
      join(root, '.agents/local/events/2026-01-01.jsonl'),
      '{"flowId":"VULZ-ACME-12"}\n',
    );

    expect(alias({ root, from: TEMP, to: REAL })).toBe('done');
    expect(FlowId.next({ root, key: KEY })).toBe('VULZ-ACME-13');
  });

  test('a chain ends at its last id; a line cannot move the flow of another project or onto a temporary id', () => {
    const line = (flowId: string, ref: string, owner = KEY) => ({
      ...EventLog.build({
        type: EventTypes.ALIAS,
        summary: 'x',
        actor: 'a',
        source: 'cli',
        flowId,
        ref,
      }),
      project: owner,
    });

    expect([...FlowAliases.of({ events: [line(TEMP, REAL), line(REAL, 'VULZ-ACME-9')] })]).toEqual([
      [TEMP, 'VULZ-ACME-9'],
      [REAL, 'VULZ-ACME-9'],
    ]);
    expect(FlowAliases.of({ events: [line(TEMP, REAL, 'OTHER')] }).size).toBe(0);
    expect(FlowAliases.of({ events: [line(REAL, TEMP)] }).size).toBe(0);
  });

  test('older than the window of a read still holds inside it, and the board reads the older flow lines through it', () => {
    const root = project();
    const now = Date.now();

    write({ root, events: [flowLine({ flowId: TEMP, title: 'old', at: now - 40 * DAY })] });
    alias({ root, from: TEMP, to: REAL });

    const db = new Database(join(root, '.agents/local/vulz.db'));

    db.run(
      `UPDATE event SET line = json_set(line, '$.ts', '${new Date(now - 30 * DAY).toISOString()}') WHERE type = 'flow-alias'`,
    );
    db.close();
    write({ root, events: [flowLine({ flowId: TEMP, title: 'new' })] });

    const since = now - DAY;
    const windowed = EventStore.readAll({ root, since }).events;

    expect(windowed.filter((event) => event.type === EventTypes.FLOW)).toMatchObject([
      { flowId: REAL },
    ]);

    const board = StatedLines.read({ root, since, key: KEY });
    const { flows } = StatedLines.shown({
      events: board.events,
      since,
      owner: '',
      key: KEY,
      host: [
        {
          id: 'gh:1',
          flowId: TEMP,
          ts: new Date(now).toISOString(),
          actor: 'dev',
          action: 'pr',
          summary: 'a pull request',
          source: 'github',
        },
      ],
    });

    expect(flows.map((flow) => flow.id)).toEqual([REAL]);
  });

  test('a relayed alias line holds in the parent', async () => {
    const child = project();
    const parent = project();

    write({ root: parent, events: [flowLine({ flowId: 'VULZ-ACME-1', title: 'parent' })] });
    write({ root: child, events: [flowLine({ flowId: TEMP, title: 'child' })] });
    alias({ root: child, from: TEMP, to: REAL });

    const db = new Database(join(child, '.agents/local/vulz.db'), { readonly: true });
    const rows = db
      .query<{ seq: number; line: string }, []>('SELECT seq, line FROM event ORDER BY seq')
      .all();

    db.close();
    mkdirSync(join(parent, '.agents/local'), { recursive: true });
    writeFileSync(join(parent, '.agents/local/keep'), '');

    const sender = new ParentSender({
      root: child,
      path: join(parent, '.agents/local/vulz.db'),
      origin: 'o',
    });

    await sender.send({ rows });
    expect(flowsOf(parent)).toContain(REAL);
    expect(flowsOf(parent)).not.toContain(TEMP);
  });
});

describe('the commands take the old id', () => {
  test('event tail does not print an alias from before its window', () => {
    const root = project();

    alias({ root, from: TEMP, to: REAL });

    const db = new Database(join(root, '.agents/local/vulz.db'));

    db.run(
      `UPDATE event SET line = json_set(line, '$.ts', '2026-01-01T00:00:00.000Z') WHERE type = 'flow-alias'`,
    );
    db.close();

    expect(run({ root, args: ['event', 'tail', '--json'] }).stdout).not.toContain('flow-alias');
  });

  test('flow set and flow show act on the flow it became, and event add keeps the id it was given', () => {
    const root = project();

    write({ root, events: [flowLine({ flowId: TEMP, title: 'Sign in' })] });
    alias({ root, from: TEMP, to: REAL });

    const set = run({ root, args: ['flow', 'set', TEMP, 'doing'] });

    expect(set.code, set.stderr).toBe(0);

    const shown = run({ root, args: ['flow', 'show', TEMP] });

    expect(shown.stdout).toContain(REAL);

    const added = run({
      root,
      args: ['event', 'add', '--type', 'deploy', '--summary', 'live', '--flow', TEMP],
    });

    expect(added.code, added.stderr).toBe(0);
    expect(
      EventStore.readAll({ root }).events.findLast((event) => event.type === EventTypes.DEPLOY)
        ?.flowId,
    ).toBe(REAL);
  });

  test('an agent cannot write an alias line', () => {
    const refused = run({
      root: project(),
      args: ['event', 'add', '--type', 'flow-alias', '--summary', 'x'],
    });

    expect(refused.code).toBe(2);
    expect(refused.stderr).not.toContain('flow-alias,');
  });
});
