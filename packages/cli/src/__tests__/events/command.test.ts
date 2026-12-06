import { afterAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EventLog, EventStore, VulzLogger } from '../../events/index.ts';
import { hermeticEnv } from '../helpers/hermetic.helper.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { runCli } from '../helpers/run.helper.ts';

afterAll(removeProjects);

/** A project folder: the manifest marks it, so a command run in it does not walk up into the repository the test run lives in. */
/** A line of the log that carries a flow: a flow exists when a line says so, and an id is never made up by hand. */
const seedLine = (id: string): string =>
  `${JSON.stringify(EventLog.build({ type: 'commit', summary: 'seed', actor: 'seed', source: 'cli', flowId: id }))}\n`;

/**
 * A day file is what an older vulcan left: it seeds the flow counter. The flows are also in the database, where the
 * commands look for them.
 */
const project = (
  opts: { files?: Record<string, string>; flows?: string[]; key?: string } = {},
): string => {
  const root = createProject({
    files: {
      '.agents/local/vulcan.manifest.json': JSON.stringify({
        project: { key: opts.key ?? 'ACME' },
      }),
      ...(opts.flows === undefined
        ? {}
        : {
            '.agents/local/events/2026-11-01.jsonl': opts.flows.map((id) => seedLine(id)).join(''),
          }),
      ...opts.files,
    },
  });

  if (opts.flows !== undefined) {
    VulzLogger.commit({
      source: 'cli',
      root,
      events: opts.flows.map((id) =>
        EventLog.build({
          type: 'commit',
          summary: 'seed',
          actor: 'seed',
          source: 'cli',
          flowId: id,
          now: Date.parse('2026-11-01T00:00:00Z'),
        }),
      ),
    });
  }

  return root;
};

/** Rows the database takes but that are not events, put in as another writer could: the lines are written whole. */
const insertRaw = (opts: { root: string; lines: string[] }): void => {
  EventStore.open({ root: opts.root }).close();

  using db = new Database(EventStore.fileOf({ root: opts.root }));

  for (const line of opts.lines) {
    db.run('INSERT INTO event (line) VALUES (?)', [line]);
  }
};

const cli = (opts: { root: string; args: string[]; env?: Record<string, string> }) =>
  runCli({
    args: ['event', ...opts.args],
    cwd: opts.root,
    env: { ...hermeticEnv(), VULCAN_ACTOR: 'pnt-vulcan-1', ...opts.env },
  });

/** The lines the command wrote to the database: the ones that seed a flow are not its output. */
const lines = (opts: { root: string }): string[] => {
  if (!EventStore.exists(opts)) {
    return [];
  }

  using db = new Database(EventStore.fileOf(opts), { readonly: true });

  return db
    .query<{ line: string }, []>('SELECT line FROM event ORDER BY seq')
    .all()
    .map((row) => row.line)
    .filter((line) => !line.includes('"summary":"seed"'));
};

/** The lines of the day files of a folder, as an older vulcan wrote them. */
const dayLines = (opts: { dir: string }) =>
  readdirSync(opts.dir)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => readFileSync(join(opts.dir, name), 'utf8').trim().split('\n'))
    .filter((line) => !line.includes('"summary":"seed"'));

describe('vulcan event add', () => {
  test('writes one line to the database and prints its id', () => {
    const root = project({ files: { '.git/HEAD': 'ref: refs/heads/feature/F-7-x\n' } });
    const result = cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'fixed the lock', '--ref', 'abc1234'],
    });

    expect(result.code, result.stderr).toBe(0);

    const [line] = lines({ root });
    const event = JSON.parse(line);

    expect(result.stdout.trim()).toBe(event.id);
    // The branch names a flow the log does not have: the line carries none.
    expect(event.flowId).toBeUndefined();
    expect(event).toMatchObject({
      type: 'commit',
      summary: 'fixed the lock',
      ref: 'abc1234',
      actor: 'pnt-vulcan-1',
      source: 'cli',
    });
  });

  // Skipped: `dir` is dropped as a feature (Q-S3-1); the last commit of this PR removes this test.

  test.skip('run from a subfolder it uses the project of that folder: the same events.dir and the same default folder', () => {
    const shared = createProject({ files: {} });
    const configured = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          events: { log: true, dir: shared },
        }),
        'packages/api/src/x.ts': 'x',
      },
    });
    const plain = project({
      files: { '.git/HEAD': 'ref: refs/heads/x\n', 'packages/api/src/x.ts': 'x' },
    });

    expect(
      cli({
        root: join(configured, 'packages/api/src'),
        args: ['add', '--type', 'pr', '--summary', 's'],
      }).code,
    ).toBe(0);
    expect(dayLines({ dir: shared })).toHaveLength(1);
    expect(existsSync(join(configured, 'packages/api/src/.agents'))).toBe(false);
    expect(cli({ root: join(configured, 'packages/api'), args: ['tail'] }).stdout).toContain(
      ' pr ',
    );

    expect(
      cli({ root: join(plain, 'packages/api'), args: ['add', '--type', 'pr', '--summary', 's'] })
        .code,
    ).toBe(0);
    expect(dayLines({ dir: join(plain, '.agents/local/events') })).toHaveLength(1);
    expect(existsSync(join(plain, 'packages/api/.agents'))).toBe(false);
  });

  test('run from a subfolder it writes to the database of the project, and makes no folder there', () => {
    const root = project({
      files: { '.git/HEAD': 'ref: refs/heads/x\n', 'packages/api/src/x.ts': 'x' },
    });

    expect(
      cli({ root: join(root, 'packages/api'), args: ['add', '--type', 'pr', '--summary', 's'] })
        .code,
    ).toBe(0);
    expect(lines({ root })).toHaveLength(1);
    expect(existsSync(join(root, 'packages/api/.agents'))).toBe(false);
    expect(cli({ root: join(root, 'packages/api/src'), args: ['tail'] }).stdout).toContain(' pr ');
  });

  test('--flow and --actor win over the branch and the environment', () => {
    const root = project({ flows: ['F-2'] });

    expect(
      cli({
        root,
        args: ['add', '--type', 'pr', '--summary', 's', '--flow', 'F-2', '--actor', 'someone'],
      }).code,
    ).toBe(0);
    expect(JSON.parse(lines({ root })[0] ?? '')).toMatchObject({
      flowId: 'VULZ-ACME-2',
      actor: 'someone',
    });
  });

  // Skipped: `dir` is dropped as a feature (Q-S3-1); the last commit of this PR removes this test.

  test.skip('a relative --dir is relative to where the command runs', () => {
    const root = project({ files: { 'sub/x.txt': 'x' } });

    expect(
      cli({
        root: join(root, 'sub'),
        args: ['add', '--type', 'pr', '--summary', 's', '--dir', 'here'],
      }).code,
    ).toBe(0);
    expect(existsSync(join(root, 'sub/here'))).toBe(true);
  });

  test('a decision carries its status; nothing else may', () => {
    const root = project({ flows: ['F-4'] });
    const approve = [
      'add',
      '--type',
      'decision',
      '--status',
      'approve',
      '--summary',
      'Phat approved the design',
    ];
    const onFlow = cli({ root, args: [...approve, '--flow', 'F-4'] });

    expect(onFlow.code, onFlow.stderr).toBe(2);
    expect(onFlow.stderr).toContain('F-4 has no flow line');
    expect(onFlow.stderr).toContain('flow set <the id flow add prints> ask');

    const ok = cli({ root, args: approve });

    expect(ok.code, ok.stderr).toBe(0);
    expect(JSON.parse(lines({ root })[0])).toMatchObject({
      type: 'decision',
      status: 'approve',
    });

    for (const status of ['park', 'reject']) {
      expect(
        cli({ root, args: ['add', '--type', 'decision', '--status', status, '--summary', 's'] })
          .code,
      ).toBe(0);
    }

    for (const args of [
      ['add', '--type', 'decision', '--summary', 's'],
      ['add', '--type', 'decision', '--status', 'maybe', '--summary', 's'],
      ['add', '--type', 'commit', '--status', 'approve', '--summary', 's'],
    ]) {
      const result = cli({ root, args });

      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toMatch(/status|decision/);
    }

    expect(lines({ root })).toHaveLength(3);
  });

  test('works with the log switched off in the manifest', () => {
    const root = project();

    expect(cli({ root, args: ['add', '--type', 'pr', '--summary', 'opened'] }).code).toBe(0);
    expect(EventStore.exists({ root })).toBe(true);
  });

  // Skipped: `dir` is dropped as a feature (Q-S3-1); the last commit of this PR removes this test.

  test.skip('--flow and --actor win; the manifest dir and --dir move the log', () => {
    const shared = createProject({ files: { '2026-11-01.jsonl': seedLine('F-2') } });
    const other = createProject({ files: {} });
    const root = createProject({
      files: {
        '.agents/local/vulcan.manifest.json': JSON.stringify({
          events: { log: true, dir: shared },
        }),
      },
    });

    expect(
      cli({
        root,
        args: ['add', '--type', 'pr', '--summary', 's', '--flow', 'F-2', '--actor', 'someone'],
      }).code,
    ).toBe(0);
    expect(JSON.parse(dayLines({ dir: shared })[0])).toMatchObject({
      flowId: 'F-2',
      actor: 'someone',
    });
    expect(
      cli({ root, args: ['add', '--type', 'pr', '--summary', 's', '--dir', other] }).code,
    ).toBe(0);
    expect(dayLines({ dir: other })).toHaveLength(1);
    expect(existsSync(join(root, '.agents/local/events'))).toBe(false);
  });

  test('a secret in the summary is redacted and the text is one line', () => {
    const root = project();

    cli({
      root,
      args: ['add', '--type', 'commit', '--summary', 'used npm_abcdefghijklmnopqrstu\nsecond'],
    });

    expect(JSON.parse(lines({ root })[0]).summary).toBe('used [redacted] second');
  });

  test('bad input exits 2 and writes nothing', () => {
    const root = project();
    const bad: string[][] = [
      ['add'],
      ['add', '--type', 'rollout', '--summary', 's'],
      ['add', '--type', 'commit'],
      ['add', '--type', 'commit', '--summary', '  '],
      ['add', '--type', 'commit', '--summary', 's', '--flow', 'flow-1'],
      ['add', '--type', 'commit', '--summary', 's', '--type', 'pr'],
      ['add', '--type', 'commit', '--summary', 's', '--nope', 'x'],
      ['add', '--type', 'commit', '--summary'],
      ['frobnicate'],
      [],
    ];

    for (const args of bad) {
      const result = cli({ root, args });

      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toMatch(/event/);
    }

    expect(EventStore.exists({ root })).toBe(false);
    expect(existsSync(join(root, '.agents/local/events'))).toBe(false);
  });

  // Skipped: `dir` is dropped as a feature (Q-S3-1); the last commit of this PR removes this test.

  test.skip('a folder it cannot write is exit 1 with the reason', () => {
    const root = project();
    const result = cli({
      root,
      args: ['add', '--type', 'pr', '--summary', 's', '--dir', '/proc/vulcan-no-such/events'],
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('cannot write the log in /proc/vulcan-no-such/events');
  });
});

describe('vulcan event tail', () => {
  const NOW = Date.now();

  const seed = (): string => {
    const root = project();

    for (const [offset, type, summary] of [
      [-3 * 86_400_000, 'commit', 'three days ago'],
      [-2000, 'pr', 'second'],
      [-5000, 'commit', 'first'],
    ] as const) {
      VulzLogger.commit({
        source: 'cli',
        root,
        events: [
          EventLog.build({
            type,
            summary,
            actor: 'a-1',
            source: 'cli',
            flowId: 'F-1',
            now: NOW + offset,
          }),
        ],
      });
    }

    return root;
  };

  test('defaults to the last 24 hours, oldest first, one readable line each', () => {
    const result = cli({ root: seed(), args: ['tail'] });
    const out = result.stdout.trim().split('\n');

    expect(result.code, result.stderr).toBe(0);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatch(/^\S+Z commit {8}a-1 VULZ-ACME-1 first$/);
    expect(out[1]).toMatch(/^\S+Z pr {12}a-1 VULZ-ACME-1 second$/);
  });

  test('--since reaches back, --json prints the lines as written', () => {
    const result = cli({
      root: seed(),
      args: ['tail', '--since', new Date(NOW - 10 * 86_400_000).toISOString(), '--json'],
    });
    const events = result.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));

    expect(events.map((event) => event.summary)).toEqual(['three days ago', 'first', 'second']);
    expect(Object.keys(events[0])).toEqual([
      'id',
      'ts',
      'project',
      'flowId',
      'actor',
      'type',
      'summary',
      'source',
    ]);
  });

  // Skipped: `dir` is dropped as a feature (Q-S3-1); the last commit of this PR removes this test.

  test.skip('--dir reads any folder; one that is not there is exit 2, the default one that is not there is empty', () => {
    const shared = createProject({ files: {} });
    const root = project();

    EventLog.append({
      dir: shared,
      event: EventLog.build({ type: 'pr', summary: 'elsewhere', actor: 'x', source: 'cli' }),
    });

    expect(cli({ root, args: ['tail', '--dir', shared] }).stdout).toContain('elsewhere');
    expect(cli({ root, args: ['tail', '--dir', join(shared, 'missing')] }).code).toBe(2);
    expect(cli({ root, args: ['tail'] })).toMatchObject({ code: 0, stdout: '' });
  });

  test('a time it cannot read is exit 2; lines that are not events are counted on stderr', () => {
    const root = seed();

    expect(cli({ root, args: ['tail', '--since', 'yesterdayish'] }).code).toBe(2);

    insertRaw({
      root,
      lines: [
        JSON.stringify({
          id: 'bad-shape-1',
          ts: new Date(NOW).toISOString(),
          type: 'commit',
          actor: 'a',
          project: 'ACME',
        }),
      ],
    });

    const result = cli({ root, args: ['tail'] });

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('skipped 1 line(s)');
  });

  test('control characters in a line written by someone else never reach the terminal, in either format', () => {
    const root = project();
    const event = EventLog.build({ type: 'commit', summary: 's', actor: 'a', source: 'cli' });

    insertRaw({
      root,
      lines: [
        JSON.stringify({
          ...event,
          project: 'ACME',
          actor: 'evil\u001b]0;pwned\u0007',
          summary: 'x\u009b2Jy',
        }),
      ],
    });

    for (const args of [['tail'], ['tail', '--json']]) {
      const out = cli({ root, args }).stdout;

      const controls = [...out].filter((character) => {
        const code = character.codePointAt(0) ?? 0;

        return character !== '\n' && (code <= 0x1f || (code >= 0x7f && code <= 0x9f));
      });

      expect(controls, args.join(' ')).toEqual([]);
      expect(out).toContain('evil');
    }
  });

  test('help lists the command; an unknown flag is exit 2', () => {
    const root = project();

    expect(runCli({ args: ['help'], cwd: root }).stdout).toContain('event add --type');
    expect(cli({ root, args: ['tail', '--bogus'] }).code).toBe(2);
  });
});

describe('vulcan flow add', () => {
  test('writes a flow line: the title is its summary, the reason is why, in the words given', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });
    const result = cli({
      root,
      args: [
        'add',
        '--type',
        'flow',
        '--title',
        'Bảng việc cho anh',
        '--why',
        'để anh thấy việc chờ anh',
      ],
    });

    expect(result.code, result.stderr).toBe(0);

    const event = JSON.parse(lines({ root })[0]);

    expect(event).toMatchObject({
      type: 'flow',
      flowId: 'VULZ-ACME-14',
      summary: 'Bảng việc cho anh',
      why: 'để anh thấy việc chờ anh',
      source: 'cli',
    });
    expect(EventLog.parse({ line: lines({ root })[0] })).toEqual(event);
  });

  test('context and next are written as given, in the words of the owner, and read back whole', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });
    const context =
      'Bảng chỉ hiện tên luồng. Việc này thêm bối cảnh: luồng là gì, đã xong gì, còn gì. Phần fold xong; còn trang và tài liệu.';
    const result = cli({
      root,
      args: [
        'add',
        '--type',
        'flow',
        '--title',
        'Bảng việc',
        '--context',
        context,
        '--next',
        'pnt-vulcan-1 mở pull request',
      ],
    });

    expect(result.code, result.stderr).toBe(0);

    const event = JSON.parse(lines({ root })[0]);

    expect(event).toMatchObject({ type: 'flow', context, next: 'pnt-vulcan-1 mở pull request' });
    expect(EventLog.parse({ line: lines({ root })[0] })).toEqual(event);
  });

  test('context takes up to 600 characters on one line, next 200, longer is refused; a secret in either is redacted', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });
    const add = ['add', '--type', 'flow', '--title', 'T'];

    for (const [flag, max] of [
      ['--context', 600],
      ['--next', 200],
    ] as const) {
      const refused = cli({ root, args: [...add, flag, 'x'.repeat(max + 1)] });

      expect(refused.code, refused.stderr).toBe(2);
      expect(refused.stderr).toContain(`${flag} is ${max + 1} characters, at most ${max}`);
    }

    expect(lines({ root }).filter((line) => line !== '')).toHaveLength(0);

    const result = cli({
      root,
      args: [
        ...add,
        '--context',
        `${'word '.repeat(100)}\nsecond line token=abcdef123456`,
        '--next',
        'x'.repeat(200),
      ],
    });

    expect(result.code, result.stderr).toBe(0);

    const event = JSON.parse(lines({ root })[0]);

    expect(Array.from(event.context as string).length).toBeLessThanOrEqual(600);
    expect(Array.from(event.next as string)).toHaveLength(200);
    expect(event.context).not.toContain('\n');
    expect(event.context).toContain('second line');

    const short = cli({ root, args: [...add, '--context', 'a b\nc token=abcdef123456'] });

    expect(short.code, short.stderr).toBe(0);
    expect(lines({ root }).join('\n')).not.toContain('abcdef123456');
  });

  test('the reason is optional, a flow line needs a title, and flow add takes no --flow', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });

    expect(cli({ root, args: ['add', '--type', 'flow', '--title', 'Only a title'] }).code).toBe(0);
    expect(JSON.parse(lines({ root })[0])).not.toHaveProperty('why');

    for (const args of [
      ['add', '--type', 'flow'],
      ['add', '--type', 'flow', '--title', '  '],
      ['add', '--type', 'flow', '--summary', 'the old way', '--title', 'Both'],
      ['add', '--type', 'flow', '--flow', 'F-12', '--title', 'A flow named'],
      ['add', '--type', 'flow', '--flow', 'bad', '--title', 'Not a flow id'],
    ]) {
      const result = cli({ root, args });

      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toContain('event:');
    }

    expect(lines({ root })).toHaveLength(1);
  });

  test('an empty or blank --context or --next is refused like an empty --title, and nothing is written', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });

    for (const extra of [
      ['--context', ''],
      ['--context', '   '],
      ['--next', ''],
      ['--next', ' \t '],
    ]) {
      const result = cli({ root, args: ['add', '--type', 'flow', '--title', 'T', ...extra] });

      expect(result.code, extra.join(' ')).toBe(2);
      expect(result.stderr).toContain(`${extra[0]} needs a short text`);
    }

    expect(lines({ root })).toEqual([]);
  });

  test('--title, --why, --context and --next belong to a flow line only', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });

    for (const extra of [
      ['--title', 'x'],
      ['--why', 'x'],
      ['--context', 'x'],
      ['--next', 'x'],
    ]) {
      const result = cli({
        root,
        args: ['add', '--type', 'commit', '--summary', 'fixed', ...extra],
      });

      expect(result.code, extra.join(' ')).toBe(2);
      expect(result.stderr).toContain('flow line only');
    }

    expect(lines({ root })).toEqual([]);
  });

  test('a secret in the title or the reason never reaches the log', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });

    cli({
      root,
      args: [
        'add',
        '--type',
        'flow',
        '--title',
        'token=ghp_abcdefghijklmnopqrstuvwxyz0123',
        '--why',
        'Bearer abcdefghijklmnop1234',
      ],
    });

    const text = lines({ root })[0];

    expect(text).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
    expect(text).not.toContain('abcdefghijklmnop1234');
  });

  test('tail shows a flow line with its title', () => {
    const root = project({ key: 'ACME', flows: ['F-12', 'F-13', 'F-3'] });

    cli({ root, args: ['add', '--type', 'flow', '--title', 'Named flow', '--why', 'because'] });

    const tail = cli({ root, args: ['tail'] });

    expect(tail.stdout).toContain('flow');
    expect(tail.stdout).toContain('VULZ-ACME-14 Named flow');
    expect(JSON.parse(cli({ root, args: ['tail', '--json'] }).stdout.trim()).why).toBe('because');
  });
});
