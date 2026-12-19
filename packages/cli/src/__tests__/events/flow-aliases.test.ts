import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AliasOutcomes, EventConstants, EventTypes } from '../../events/common/index.ts';
import { FlowAliases } from '../../events/flow-aliases.ts';
import { FlowId } from '../../events/flow-id.ts';
import { FlowState } from '../../events/flow-state.ts';
import { FlowSteps } from '../../events/flow-steps.ts';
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

const project = (): string => {
  return createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: KEY },
        events: { log: true },
      }),
    },
  });
};

const run = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: opts.args,
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'dev-a-1' },
  });
};

const flowLine = (opts: { flowId: string; title: string; at?: number }) => {
  return EventLog.build({
    type: EventTypes.FLOW,
    summary: opts.title,
    actor: 'dev-a-1',
    source: 'cli',
    flowId: opts.flowId,
    ...(opts.at === undefined ? {} : { now: opts.at }),
  });
};

const write = (opts: { root: string; events: ReturnType<typeof flowLine>[] }): void => {
  using store = EventStore.open({ root: opts.root });

  store.append({ project: KEY, events: opts.events });
};

const alias = (opts: { root: string; from: string; to: string }) => {
  using store = EventStore.open({ root: opts.root });

  return store.flowAlias({ project: KEY, from: opts.from, to: opts.to });
};

const flowsOf = (root: string): (string | undefined)[] => {
  return EventStore.readAll({ root })
    .events.filter((event) => {
      return event.type === EventTypes.FLOW;
    })
    .map((event) => {
      return event.flowId;
    });
};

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
      EventStore.readAll({ root }).events.find((event) => {
        return event.queue !== undefined;
      })?.queue,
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
    expect(() => {
      return alias({ root, from: TEMP, to: 'VULZ-OTHER-1' });
    }).toThrow('not an alias');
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
    const line = (flowId: string, ref: string, owner = KEY) => {
      return {
        ...EventLog.build({
          type: EventTypes.ALIAS,
          summary: 'x',
          actor: 'a',
          source: 'cli',
          flowId,
          ref,
        }),
        project: owner,
      };
    };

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

    expect(
      windowed.filter((event) => {
        return event.type === EventTypes.FLOW;
      }),
    ).toMatchObject([{ flowId: REAL }]);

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

    expect(
      flows.map((flow) => {
        return flow.id;
      }),
    ).toEqual([REAL]);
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
      EventStore.readAll({ root }).events.findLast((event) => {
        return event.type === EventTypes.DEPLOY;
      })?.flowId,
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

describe('a number that was renumbered stays used', () => {
  test('a server renumbers a flow before any local number: the old number is not given out again', () => {
    const root = project();
    let temp: string;

    {
      using store = EventStore.open({ root });

      temp = store.flowTemp({ project: KEY });
    }

    alias({ root, from: temp, to: 'VULZ-ACME-5' });
    alias({ root, from: 'VULZ-ACME-5', to: 'VULZ-ACME-3' });

    // The store alone, with no seed from the claim files: the rows must say that 5 was given out.
    using store = EventStore.open({ root });

    expect(store.flowNext({ project: KEY, seed: 0 })).toBe('VULZ-ACME-6');
  });

  test('the number of an alias is claimed, so an older release does not give it out', () => {
    const root = project();

    write({ root, events: [flowLine({ flowId: TEMP, title: 'x' })] });
    alias({ root, from: TEMP, to: REAL });

    expect(existsSync(join(root, '.agents/local/events/.flow-ids/ACME-7'))).toBe(true);
  });

  test('a number an older release claimed is not taken by an alias', () => {
    const root = project();

    mkdirSync(join(root, '.agents/local/events/.flow-ids'), { recursive: true });
    writeFileSync(join(root, '.agents/local/events/.flow-ids/ACME-7'), '');
    write({ root, events: [flowLine({ flowId: TEMP, title: 'x' })] });

    expect(alias({ root, from: TEMP, to: REAL })).toBe(AliasOutcomes.TAKEN);
    expect(flowsOf(root)).toEqual([TEMP]);
  });
});

describe('a caller that holds the old id', () => {
  const done = (): { root: string; events: ReturnType<typeof flowLine>[] } => {
    const root = project();

    write({
      root,
      events: [
        {
          ...flowLine({ flowId: TEMP, title: 'x' }),
          said: { state: 'done', by: 'dev-a-1', at: new Date().toISOString() },
        },
      ],
    });
    alias({ root, from: TEMP, to: REAL });

    return { root, events: EventStore.readAll({ root }).events };
  };

  test('sees that the flow is closed', () => {
    const { events } = done();

    expect(FlowState.isClosed({ events, flowId: TEMP, key: KEY })).toBe(true);
  });

  test('finds its flow line, so event add points at flow set and not at a new flow', () => {
    const { root, events } = done();

    expect(FlowSteps.lastLine({ events, flowId: TEMP, key: KEY })?.flowId).toBe(REAL);

    const asked = run({
      root,
      args: ['event', 'add', '--type', 'needs-owner', '--flow', TEMP, '--summary', 'q'],
    });

    expect(asked.stderr).toContain(`flow set ${TEMP}`);
    expect(asked.stderr).not.toContain('flow add');
  });

  test('flow show of a temporary id of another project says whose it is', () => {
    const root = project();

    write({ root, events: [flowLine({ flowId: TEMP, title: 'x' })] });

    const shown = run({ root, args: ['flow', 'show', 'VULZ-OTHER-TABCDEFGH'] });

    expect(shown.stderr).toContain('OTHER');
    expect(shown.stderr).toContain('project');
  });
});

describe('where the alias lines are read from', () => {
  test('through an index of their type, whatever wrote them, and a line that only holds the word is not one', () => {
    const root = project();

    write({
      root,
      events: [flowLine({ flowId: TEMP, title: 'about the flow-alias line' })],
    });

    const db = new Database(EventStore.fileOf({ root }));
    const line = EventLog.lineOf({
      project: KEY,
      events: [
        EventLog.build({
          type: EventTypes.ALIAS,
          flowId: TEMP,
          ref: REAL,
          actor: 'vulcan',
          source: 'shipper',
          summary: 'by hand',
        }),
      ],
    })[0];

    db.prepare('INSERT INTO event (line) VALUES (?)').run(line ?? '');

    const plan = db
      .query<{ detail: string }, []>(
        "EXPLAIN QUERY PLAN SELECT line FROM event WHERE type = 'flow-alias' ORDER BY +ts, seq",
      )
      .all()
      .map((row) => {
        return row.detail;
      })
      .join(' ');

    db.close();

    expect(plan).toContain('event_alias');
    expect(flowsOf(root)).toEqual([REAL]);
  });
});

describe('alias lines relayed from a child', () => {
  const relay = async (opts: { parent: string; pairs: [string, string][] }) => {
    const child = project();
    const lines = EventLog.lineOf({
      project: KEY,
      events: opts.pairs.map(([from, to]) => {
        return EventLog.build({
          type: EventTypes.ALIAS,
          flowId: from,
          ref: to,
          actor: 'vulcan',
          source: 'shipper',
          summary: `${from} is ${to}`,
        });
      }),
    });
    const sender = new ParentSender({
      root: child,
      path: EventStore.fileOf({ root: opts.parent }),
      origin: 'o',
    });
    const sent = await sender.send({
      rows: lines.map((line, index) => {
        return { seq: index + 1, id: `row${index}`, line };
      }),
    });

    return sent;
  };

  const emptyParent = (): string => {
    const parent = project();

    write({ root: parent, events: [] });

    return parent;
  };

  test('one that would close a cycle is refused and kept as a dead letter', async () => {
    const parent = emptyParent();
    const sent = await relay({
      parent,
      pairs: [
        ['VULZ-ACME-3', 'VULZ-ACME-4'],
        ['VULZ-ACME-4', 'VULZ-ACME-3'],
      ],
    });

    expect(sent).toMatchObject({ ackedSeq: 2, dead: [{ reason: 'bad_event' }] });
    write({ root: parent, events: [flowLine({ flowId: 'VULZ-ACME-3', title: 'x' })] });
    expect(flowsOf(parent)).toEqual(['VULZ-ACME-4']);
  });

  test('a child cannot renumber a numbered flow of the parent own project; a temporary one it may', async () => {
    const parent = project();

    FlowId.next({ root: parent, key: KEY });

    const sent = await relay({
      parent,
      pairs: [
        ['VULZ-ACME-1', 'VULZ-ACME-9'],
        [TEMP, REAL],
      ],
    });

    expect(sent).toMatchObject({ dead: [{ reason: 'scope' }] });
    write({
      root: parent,
      events: [
        flowLine({ flowId: 'VULZ-ACME-1', title: 'mine' }),
        flowLine({ flowId: TEMP, title: 'child' }),
      ],
    });
    expect(flowsOf(parent)).toEqual(['VULZ-ACME-1', REAL]);
  });

  test('stored lines that go round already move nothing', () => {
    const pair = (from: string, to: string) => {
      return EventLog.build({
        type: EventTypes.ALIAS,
        flowId: from,
        ref: to,
        actor: 'vulcan',
        source: 'shipper',
        summary: 'x',
      });
    };

    const events = [pair('VULZ-ACME-3', 'VULZ-ACME-4'), pair('VULZ-ACME-4', 'VULZ-ACME-3')];

    expect([...FlowAliases.of({ events })]).toEqual([]);
  });
});
