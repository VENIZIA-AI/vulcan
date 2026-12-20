import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventFlow, EventLog, EventRetention, EventStore, FlowId } from '../../events/index.ts';
import type { IEvent } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';
import { statedFlows } from '../helpers/stated-flows.helper.ts';

afterAll(removeProjects);

const BASE = Date.parse('2026-11-01T09:00:00Z');

const eventOf = (id: string, order = 0): IEvent => {
  return EventLog.build({
    type: 'commit',
    summary: 'seed',
    actor: 'a',
    source: 'cli',
    flowId: id,
    now: BASE + order * 1000,
  });
};

const line = (id: string, order = 0): string => {
  return `${JSON.stringify(eventOf(id, order))}\n`;
};

/** Puts events into the log of the project as an older release would have left them: the day file, which seeds the counter, and the database, which the commands read. */
const insert = (opts: { root: string; events: IEvent[] }): void => {
  EventStore.open({ root: opts.root }).close();

  const db = new Database(EventStore.fileOf({ root: opts.root }));

  for (const event of opts.events) {
    db.prepare('INSERT INTO event (line) VALUES (?)').run(
      JSON.stringify({ ...event, project: 'ACME' }),
    );
  }

  db.close();
};

const project = (opts: { key?: string; seeds?: string[]; branch?: string } = {}): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify(
        opts.key === undefined ? {} : { project: { key: opts.key } },
      ),
      ...(opts.seeds === undefined
        ? {}
        : {
            '.agents/local/events/2026-11-01.jsonl': opts.seeds
              .map((id, order) => {
                return line(id, order);
              })
              .join(''),
          }),
      ...(opts.branch === undefined ? {} : { '.git/HEAD': `ref: refs/heads/${opts.branch}\n` }),
    },
  });

  if (opts.seeds !== undefined) {
    insert({
      root,
      events: opts.seeds.map((id, order) => {
        return eventOf(id, order);
      }),
    });
  }

  return root;
};

const events = (root: string) => {
  return join(root, '.agents/local/events');
};

const cli = (opts: { root: string; args: string[] }) => {
  return runCli({
    args: ['event', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1' },
  });
};

const flowIds = (root: string): string[] => {
  return EventStore.readAll({ root }).events.flatMap((event) => {
    return event.type === 'flow' && event.flowId !== undefined ? [event.flowId] : [];
  });
};

describe('a flow made by the command', () => {
  test('a flow line with no id makes the next one for the key, and prints it', () => {
    const root = project({ key: 'ACME' });
    const first = cli({ root, args: ['add', '--type', 'flow', '--title', 'Sign in'] });
    const second = cli({ root, args: ['add', '--type', 'flow', '--title', 'Pay'] });

    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout.trim()).toBe('VULZ-ACME-1');
    expect(second.stdout.trim()).toBe('VULZ-ACME-2');
    expect(flowIds(root)).toEqual(['VULZ-ACME-1', 'VULZ-ACME-2']);
  });

  test('without a project key the command refuses and says what to set; nothing is written', () => {
    const root = project();
    const result = cli({ root, args: ['add', '--type', 'flow', '--title', 'Sign in'] });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('project.key');
    expect(existsSync(events(root))).toBe(false);
  });

  test('the number goes above every older F-n of the log, and a flow line on the branch of a flow is a new flow', () => {
    const root = project({ key: 'ACME', seeds: ['F-9', 'F-12'], branch: 'feature/F-12-x' });
    const onBranch = cli({ root, args: ['add', '--type', 'flow', '--title', 'New'] });
    const off = project({ key: 'ACME', seeds: ['F-9', 'F-12'] });
    const made = cli({ root: off, args: ['add', '--type', 'flow', '--title', 'New'] });

    expect(onBranch.code, onBranch.stderr).toBe(0);
    expect(onBranch.stdout.trim()).toBe('VULZ-ACME-13');
    expect(flowIds(root)).toEqual(['VULZ-ACME-13']);
    expect(made.stdout.trim()).toBe('VULZ-ACME-13');
  });
});

describe('--flow must name a flow that exists', () => {
  test('an id the log does not have is refused, with the recent flows listed, and nothing is written', () => {
    const root = project({ key: 'ACME', seeds: ['VULZ-ACME-1', 'VULZ-ACME-2'] });
    const result = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'x', '--flow', 'VULZ-ACME-99'],
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('no flow VULZ-ACME-99');
    expect(result.stderr).toContain('VULZ-ACME-2, VULZ-ACME-1');
    expect(EventStore.readAll({ root }).events).toHaveLength(2);
  });

  test('a log with no flow says so, and an id of a wrong shape is refused as before', () => {
    const root = project({ key: 'ACME' });
    const none = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'x', '--flow', 'VULZ-ACME-1'],
    });
    const shape = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'x', '--flow', 'acme-1'],
    });

    expect(none.stderr).toContain('no flow yet');
    expect(shape.code).toBe(2);
    expect(shape.stderr).toContain('must look like');
  });

  test('an older F-n of the log is the same flow as VULZ-<key>-n, whichever is written', () => {
    const root = project({ key: 'ACME', seeds: ['F-7'] });
    const asNew = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'x', '--flow', 'VULZ-ACME-7'],
    });
    const asOld = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'x', '--flow', 'F-7'],
    });

    expect(asNew.code, asNew.stderr).toBe(0);
    expect(asOld.code, asOld.stderr).toBe(0);
  });

  test('a flow named only by the branch and not in the log is not taken: the line carries no flow', () => {
    const root = project({ key: 'ACME', branch: 'feature/VULZ-ACME-5-x' });
    const result = cli({ root, args: ['add', '--type', 'commit', '--summary', 'x'] });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain('VULZ-ACME-5');
    expect(EventStore.readAll({ root }).events[0].flowId).toBeUndefined();
  });
});

describe('a number is claimed, never given twice', () => {
  const nextIn = (root: string, count: number): Promise<string[]> => {
    const script = `import { FlowId } from '${join(import.meta.dir, '..', '..', 'events', 'flow-id.ts')}'; console.log(FlowId.next({ root: ${JSON.stringify(root)}, key: 'ACME' }));`;

    return Promise.all(
      Array.from({ length: count }, () => {
        return Bun.spawn(['bun', '-e', script], { stdout: 'pipe', stderr: 'pipe' });
      }).map((proc) => {
        return new Response(proc.stdout).text();
      }),
    ).then((printed) => {
      return printed.map((text) => {
        return text.trim();
      });
    });
  };

  test('a number is claimed by a file, and the next search starts above every claim, also when the log has none', () => {
    const root = createProject({ files: {} });
    const dir = events(root);

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-1');
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-2');
    expect(readdirSync(join(dir, '.flow-ids')).sort()).toEqual(['ACME-1', 'ACME-2']);
    expect(EventStore.readAll({ root }).events).toEqual([]);
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-3');
  });

  test('a key counts on its own; the log counts for it, and an older F-n for every key', () => {
    const root = createProject({ files: {} });
    const dir = events(root);

    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '2026-11-01.jsonl'), line('VULZ-ACME-6') + line('F-9'));

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-10');
    expect(FlowId.next({ root, key: 'OTHER' })).toBe('VULZ-OTHER-10');
  });

  test('a claim someone just made is stepped over, not shared: the search goes on to a free number', () => {
    const root = createProject({ files: {} });
    const dir = events(root);

    mkdirSync(join(dir, '.flow-ids'), { recursive: true });
    writeFileSync(join(dir, '.flow-ids', 'ACME-1'), '');
    writeFileSync(join(dir, '.flow-ids', 'ACME-2'), '');
    writeFileSync(join(dir, '.flow-ids', 'ACME-x'), '');
    writeFileSync(join(dir, '.flow-ids', 'OTHER-40'), '');

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-3');
  });

  test('a name whose number is not a plain whole number is ignored: ACME-1e21 does not make VULZ-ACME-1e+21', () => {
    const root = createProject({ files: {} });
    const dir = events(root);

    mkdirSync(join(dir, '.flow-ids'), { recursive: true });
    writeFileSync(join(dir, '.flow-ids', 'ACME-1e21'), '');
    writeFileSync(join(dir, '.flow-ids', 'ACME-99999999999999999999'), '');
    writeFileSync(join(dir, '2026-11-01.jsonl'), line('VULZ-ACME-99999999999999999999'));

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-1');
    expect(FlowId.numberOf({ id: 'VULZ-ACME-12' })).toBe(12);
    expect(FlowId.numberOf({ id: 'VULZ-ACME-99999999999999999999' })).toBe(0);
  });

  test('twelve processes, fifteen rounds, with a claim that was made a moment before: every id is different', async () => {
    for (let round = 0; round < 15; round++) {
      const own = createProject({ files: {} });
      const dir = events(own);

      mkdirSync(join(dir, '.flow-ids'), { recursive: true });
      writeFileSync(join(dir, '.flow-ids', 'ACME-1'), '');

      const ids = await nextIn(own, 12);

      expect(new Set(ids).size, `round ${round}: ${ids.join(' ')}`).toBe(12);
      expect(
        ids.every((id) => {
          return /^VULZ-ACME-\d+$/.test(id);
        }),
      ).toBe(true);
      expect(
        Math.min(
          ...ids.map((id) => {
            return FlowId.numberOf({ id });
          }),
        ),
      ).toBeGreaterThan(1);
    }
  }, 60_000);
});

describe('where an id is read from', () => {
  test('a message, a branch and a pull request name a flow in the new form and in the older one', () => {
    expect(EventFlow.fromText({ text: 'Flow: VULZ-ACME-15\nthe rest' })).toBe('VULZ-ACME-15');
    expect(EventFlow.fromText({ text: 'Flow: F-15' })).toBe('F-15');
    expect(EventFlow.fromBranchName({ branch: 'feature/VULZ-ACME-15-sign-in' })).toBe(
      'VULZ-ACME-15',
    );
    expect(EventFlow.fromBranchName({ branch: 'VULZ-AB1-2' })).toBe('VULZ-AB1-2');
    expect(EventFlow.fromBranchName({ branch: 'feature/F-12-x' })).toBe('F-12');
    expect(EventFlow.fromBranchName({ branch: 'feature/VULZ-acme-15-x' })).toBeUndefined();
    expect(EventFlow.fromBranchName({ branch: 'feature/NOVULZ-ACME-15-x' })).toBeUndefined();
  });

  test('FlowId.canon shows an older id in the new form when the project has a key, and never changes a new one', () => {
    expect(FlowId.canon({ id: 'F-12', key: 'ACME' })).toBe('VULZ-ACME-12');
    expect(FlowId.canon({ id: 'F-12' })).toBe('F-12');
    expect(FlowId.canon({ id: 'VULZ-ACME-12', key: 'ACME' })).toBe('VULZ-ACME-12');
    expect(FlowId.canon({ id: 'Unsorted', key: 'ACME' })).toBe('Unsorted');
  });
});

describe('StatedLines shows an older id in the new form', () => {
  const flowsOf = (opts: { key?: string }): string[] => {
    const root = project({ key: opts.key, seeds: ['F-12', 'VULZ-ACME-12', 'F-3'] });

    return statedFlows({ root, since: 0 })
      .map((flow) => {
        return flow.id;
      })
      .sort();
  };

  test('with a key, F-12 and VULZ-ACME-12 are one flow, and the log is not rewritten', () => {
    expect(flowsOf({ key: 'ACME' })).toEqual(['VULZ-ACME-12', 'VULZ-ACME-3']);

    const root = project({ key: 'ACME', seeds: ['F-12'] });

    expect(EventStore.readAll({ root }).events[0].flowId).toBe('F-12');
  });

  test('without a key the ids stay as they are', () => {
    expect(flowsOf({})).toEqual(['F-12', 'F-3', 'VULZ-ACME-12']);
  });
});

describe('the claims are not part of the log', () => {
  test('the retention never touches the claims: only rows go', () => {
    const root = createProject({ files: {} });
    const dir = events(root);

    FlowId.next({ root, key: 'ACME' });
    insert({ root, events: [eventOf('F-1')] });

    const claims = readdirSync(join(dir, '.flow-ids'), { recursive: true });
    const limits = { maxBytes: 1, maxAgeDays: 1 };
    const plan = EventRetention.plan({ root, limits, now: Date.now() });
    const result = EventRetention.run({ root, limits, now: Date.now() });

    expect(plan.seqs).toHaveLength(1);
    expect(result.rows).toBe(1);
    expect(EventStore.readAll({ root }).events).toEqual([]);
    expect(readdirSync(join(dir, '.flow-ids'), { recursive: true })).toEqual(claims);
    expect(JSON.stringify(plan)).not.toContain('.flow-ids');
  });
});

describe('a flow line on the branch of a flow, open or over, makes a new flow', () => {
  const eventsOf = (
    lines: {
      type: 'commit' | 'pr' | 'decision';
      ref?: string;
      status?: 'approve' | 'park' | 'reject';
    }[],
  ): IEvent[] => {
    return lines.map((one, order) => {
      return EventLog.build({
        type: one.type,
        summary: 'x',
        actor: 'a',
        source: 'cli',
        flowId: 'VULZ-ACME-4',
        now: Date.parse('2026-11-01T09:00:00Z') + order * 1000,
        ...(one.ref === undefined ? {} : { ref: one.ref }),
        ...(one.status === undefined ? {} : { status: one.status }),
      });
    });
  };

  const log = (lines: Parameters<typeof eventsOf>[0]): string => {
    return eventsOf(lines)
      .map((one) => {
        return JSON.stringify(one);
      })
      .join('\n');
  };

  const seeded = (
    lines: Parameters<typeof eventsOf>[0],
    extra: Record<string, string> = {},
  ): string => {
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({ project: { key: 'ACME' } }),
        '.agents/local/events/2026-11-01.jsonl': `${log(lines)}\n`,
        ...extra,
      },
    });

    insert({ root, events: eventsOf(lines) });

    return root;
  };

  const made = (lines: Parameters<typeof eventsOf>[0]): string => {
    const root = seeded(lines, { '.git/HEAD': 'ref: refs/heads/feature/VULZ-ACME-4-x\n' });

    return cli({ root, args: ['add', '--type', 'flow', '--title', 'T'] }).stdout.trim();
  };

  const CASES: [string, Parameters<typeof eventsOf>[0]][] = [
    ['open', [{ type: 'commit' }]],
    ['merged', [{ type: 'pr', ref: 'merged:9' }]],
    ['merged with a #', [{ type: 'pr', ref: 'merged:#9' }]],
    ['parked', [{ type: 'decision', status: 'park' }]],
    ['rejected', [{ type: 'decision', status: 'reject' }]],
    ['approved', [{ type: 'decision', status: 'approve' }]],
    [
      'reopened by an approval after a park',
      [
        { type: 'decision', status: 'park' },
        { type: 'decision', status: 'approve' },
      ],
    ],
    ['reopened by work after the merge', [{ type: 'pr', ref: 'merged:9' }, { type: 'commit' }]],
  ];

  test.each(CASES)(
    '%s: a flow line with no --flow is a new flow with the next number',
    (_label, lines) => {
      expect(made(lines)).toBe('VULZ-ACME-5');
    },
  );

  test('event add --flow names a flow that is over on purpose, and is taken', () => {
    const root = seeded([{ type: 'pr', ref: 'merged:9' }]);
    const result = cli({
      root,
      args: ['add', '--type', 'commit', '--flow', 'VULZ-ACME-4', '--summary', 'T'],
    });

    expect(result.code, result.stderr).toBe(0);
  });
});

describe('FlowId.seed: the counter from what an older vulcan left', () => {
  const claim = (opts: { root: string; names: string[] }): void => {
    mkdirSync(join(events(opts.root), '.flow-ids'), { recursive: true });

    for (const name of opts.names) {
      writeFileSync(join(events(opts.root), '.flow-ids', name), '');
    }
  };

  const dayFile = (opts: { root: string; ids: string[] }): void => {
    mkdirSync(events(opts.root), { recursive: true });
    writeFileSync(
      join(events(opts.root), '2026-11-01.jsonl'),
      opts.ids
        .map((id, order) => {
          return line(id, order);
        })
        .join(''),
    );
  };

  const removeDayFiles = (root: string): void => {
    const names = readdirSync(events(root)).filter((entry) => {
      return entry.endsWith('.jsonl');
    });

    for (const name of names) {
      rmSync(join(events(root), name));
    }
  };

  test('claims only: the counter starts above the highest claim of the key', () => {
    const root = createProject({ files: {} });

    claim({ root, names: ['ACME-4', 'ACME-7', 'OTHER-40'] });

    expect(FlowId.seed({ root, key: 'ACME' })).toBe(true);
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-8');
  });

  test('day files only: the counter starts above the highest number of the files, an older F-n included', () => {
    const root = createProject({ files: {} });

    dayFile({ root, ids: ['VULZ-ACME-6', 'F-9'] });

    expect(FlowId.seed({ root, key: 'ACME' })).toBe(true);
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-10');
  });

  test('both: the higher of the two wins, whichever it is', () => {
    const claims = createProject({ files: {} });
    const files = createProject({ files: {} });

    claim({ root: claims, names: ['ACME-12'] });
    dayFile({ root: claims, ids: ['VULZ-ACME-6'] });
    claim({ root: files, names: ['ACME-3'] });
    dayFile({ root: files, ids: ['VULZ-ACME-9'] });

    expect(FlowId.seed({ root: claims, key: 'ACME' })).toBe(true);
    expect(FlowId.seed({ root: files, key: 'ACME' })).toBe(true);
    expect(FlowId.next({ root: claims, key: 'ACME' })).toBe('VULZ-ACME-13');
    expect(FlowId.next({ root: files, key: 'ACME' })).toBe('VULZ-ACME-10');
  });

  test('a counter that is already there is left as it is, and seed says so', () => {
    const root = createProject({ files: {} });

    dayFile({ root, ids: ['F-99'] });

    using store = EventStore.open({ root });

    expect(store.seedCounter({ project: 'ACME', seed: 4 })).toBe(true);
    expect(store.seedCounter({ project: 'ACME', seed: 50 })).toBe(false);
    expect(FlowId.seed({ root, key: 'ACME' })).toBe(false);
    expect(FlowId.seed({ root, key: 'ACME' })).toBe(false);
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-5');
  });

  test('no old data seeds zero: the first id is 1, and a second seed does nothing', () => {
    const root = createProject({ files: {} });

    expect(FlowId.seed({ root, key: 'ACME' })).toBe(true);
    expect(FlowId.seed({ root, key: 'ACME' })).toBe(false);
    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-1');
  });

  test('once seeded, deleting the day files does not bring the numbers back to 1; neither does deleting the claims', () => {
    const root = createProject({ files: {} });

    claim({ root, names: ['ACME-7'] });
    dayFile({ root, ids: ['VULZ-ACME-9'] });
    FlowId.seed({ root, key: 'ACME' });
    removeDayFiles(root);

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-10');

    rmSync(join(events(root), '.flow-ids'), { recursive: true });

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-11');
  });
});

describe('vulcan project sync seeds the flow numbers', () => {
  const synced = (opts: { args?: string[]; withKey?: boolean } = {}) => {
    const root = createProject({
      files: {
        '.configs/vulcan.config.mts':
          "export default { project: { name: 'acme', key: 'ACME' } };\n",
        'AGENTS.md': '# x\n',
        '.agents/local/events/2026-11-01.jsonl': line('VULZ-ACME-7'),
        ...(opts.withKey === false
          ? {}
          : { '.agents/local/vulcan.manifest.json': JSON.stringify({ project: { key: 'ACME' } }) }),
      },
    });
    const result = runCli({
      args: ['project', 'sync', '--agents', 'claude', ...(opts.args ?? [])],
      cwd: root,
      env: hermeticEnv(),
    });

    return { root, result };
  };

  test('after a sync the day files can go: the next id is the one above the last', () => {
    const { root, result } = synced();

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toContain('seeded');
    expect(result.stderr).toContain('flow numbers of ACME');

    rmSync(join(events(root), '2026-11-01.jsonl'));

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-8');
  });

  test('a second sync seeds nothing and says nothing', () => {
    const { root } = synced();
    const again = runCli({
      args: ['project', 'sync', '--agents', 'claude'],
      cwd: root,
      env: hermeticEnv(),
    });

    expect(again.code, again.stderr).toBe(0);
    expect(again.stderr).not.toContain('seeded');
  });

  test('a first sync, where the manifest has no key yet, seeds from the key the sync wrote', () => {
    const { root, result } = synced({ withKey: false });

    expect(result.code, result.stderr).toBe(0);

    rmSync(join(events(root), '2026-11-01.jsonl'));

    expect(FlowId.next({ root, key: 'ACME' })).toBe('VULZ-ACME-8');
  });

  test('--dry-run seeds nothing and makes no database', () => {
    const { root, result } = synced({ args: ['--dry-run'] });

    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).not.toContain('seeded');
    expect(existsSync(EventStore.fileOf({ root }))).toBe(false);
  });
});
