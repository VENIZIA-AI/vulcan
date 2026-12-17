import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { join } from 'node:path';
import {
  EventConstants,
  EventStore,
  EventStoreError,
  EventTypes,
  VulzLogger,
} from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const NOW = Date.parse('2026-12-01T10:00:00.000Z');

const projectOf = (opts: { key?: string } = {}): string => {
  return createProject({
    files:
      opts.key === undefined
        ? {}
        : {
            [EventConstants.MANIFEST_FILE]: JSON.stringify({
              project: { key: opts.key },
              events: { log: true },
            }),
          },
  });
};

const MODULE = join(import.meta.dir, '..', '..', 'events', 'index.ts');

const runChild = async (opts: { script: string; args: string[] }) => {
  const run = Bun.spawn([process.execPath, '-e', opts.script, MODULE, ...opts.args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const out = await Bun.readableStreamToText(run.stdout);
  const err = await Bun.readableStreamToText(run.stderr);
  const code = await run.exited;

  return { out, err, code };
};

const CHILD = `const { VulzLogger } = await import(process.argv[1]);
const use = process.argv[3] === 'on';
const level = process.argv[4] ?? 'info';
using logger = VulzLogger.open({ root: process.argv[2], source: process.argv[5] ?? 'cli', console: use ? { use: true, level } : { use: false } });
logger.event({ type: 'flow', actor: 'a', summary: 'hello', flowId: 'VULZ-ACME-1' });
process.stdout.write(String(Object.keys(require.cache).some((path) => path.includes('/winston/'))));`;

/** A hook of the real code path: the event hook writes a line, and the module registry is asked whether winston is in it. */
const HOOK_CHILD = `const { EventHook } = await import(process.argv[1]);
EventHook.run({ root: process.argv[2], input: { hook_event_name: 'SessionStart', session_id: 'abcdef12-3456-7890', cwd: process.argv[2] }, env: { VULCAN_ACTOR: 'a' } });
process.stdout.write(String(Object.keys(require.cache).some((path) => path.includes('/winston/'))));`;

describe('VulzLogger', () => {
  test('commits the event before it returns, with id, ts, project and source set', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    const event = logger.event({
      type: EventTypes.FLOW,
      actor: 'a',
      summary: 'one',
      flowId: 'VULZ-ACME-1',
      now: NOW,
    });

    expect(event).toMatchObject({ project: 'ACME', source: 'cli', ts: '2026-12-01T10:00:00.000Z' });
    expect(event.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );

    using store = EventStore.open({ root, readonly: true });

    expect(store.read({}).events).toEqual([event]);
  });

  test('the time inside the id is the ts of the event, also when the caller passes now', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    const event = logger.event({ type: EventTypes.FLOW, actor: 'a', summary: 'one', now: NOW });

    expect(Number.parseInt(event.id.replaceAll('-', '').slice(0, 12), 16)).toBe(NOW);
  });

  test('ids of one writer order by time and do not collide', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    const ids = Array.from({ length: 300 }, () => {
      return logger.event({ type: EventTypes.FLOW, actor: 'a', summary: 'x' }).id;
    });

    expect(new Set(ids).size).toBe(300);
    expect([...ids].sort()).toEqual(ids);
  });

  test('a project with no key is refused, naming what to run', () => {
    expect(() => {
      return VulzLogger.open({ root: projectOf(), source: 'cli', console: { use: false } });
    }).toThrow('project sync');
  });

  test('it throws when the commit cannot be made: the database is closed under it', () => {
    const root = projectOf({ key: 'ACME' });
    const logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    logger.close();

    expect(() => {
      return logger.event({
        type: EventTypes.FLOW,
        actor: 'a',
        summary: 'x',
        flowId: 'VULZ-ACME-1',
      });
    }).toThrow();
  });

  test('a line the database refuses is thrown, as one error type', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    expect(() => {
      return logger.commit({
        events: [
          {
            id: 'short',
            ts: '2026-12-01T10:00:00.000Z',
            type: EventTypes.FLOW,
            actor: 'a',
            summary: 'x',
            source: 'cli',
          },
        ],
      });
    }).toThrow(EventStoreError);
  });

  test('a legacy F-n flow id is stored as VULZ-<key>-n, and a flow of another project is refused', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    const legacy = logger.event({ type: EventTypes.FLOW, actor: 'a', summary: 'x', flowId: 'F-7' });

    expect(legacy.flowId).toBe('VULZ-ACME-7');
    expect(EventStore.readAll({ root }).events[0]?.flowId).toBe('VULZ-ACME-7');
    expect(() => {
      return logger.event({
        type: EventTypes.FLOW,
        actor: 'a',
        summary: 'x',
        flowId: 'VULZ-OTHER-5',
      });
    }).toThrow('not a flow of project ACME');
    expect(EventStore.readAll({ root }).events).toHaveLength(1);
  });

  test('the source of the logger is the source of every event, whatever the event said', () => {
    const root = projectOf({ key: 'ACME' });
    const [written] = VulzLogger.commit({
      root,
      source: 'git-hook',
      events: [
        {
          id: 'abcdefgh-1',
          ts: '2026-12-01T10:00:00.000Z',
          type: EventTypes.COMMIT,
          actor: 'a',
          summary: 'x',
          source: 'cli',
        },
      ],
    });

    expect(written?.source).toBe('git-hook');
  });

  test('a hook logger keeps the one connection of the process; a command logger closes its own', () => {
    const root = projectOf({ key: 'ACME' });
    const hook = VulzLogger.open({ root, source: 'claude-hook', console: { use: false } });

    hook.event({ type: EventTypes.FLOW, actor: 'a', summary: 'one' });
    hook.close();

    const again = VulzLogger.open({ root, source: 'claude-hook', console: { use: false } });

    expect(() => {
      return again.event({ type: EventTypes.FLOW, actor: 'a', summary: 'two' });
    }).not.toThrow();
    expect(EventStore.readAll({ root }).events).toHaveLength(2);
  });

  test('a command (console off) writes nothing to the terminal and loads no winston', async () => {
    const root = projectOf({ key: 'ACME' });
    const result = await runChild({ script: CHILD, args: [root, 'off'] });

    expect(result).toEqual({ out: 'false', err: '', code: 0 });
  });

  test('a hook writes through the logger and loads no winston, in the module registry of the process', async () => {
    const root = projectOf({ key: 'ACME' });
    const result = await runChild({ script: HOOK_CHILD, args: [root] });

    expect(result).toEqual({ out: 'false', err: '', code: 0 });
    expect(EventStore.readAll({ root }).events.length).toBeGreaterThan(0);
  });

  test('a console line loads winston on the first event and goes to stderr, never stdout', async () => {
    const root = projectOf({ key: 'ACME' });
    const result = await runChild({ script: CHILD, args: [root, 'on', 'info'] });

    expect(result.code).toBe(0);
    expect(result.out).toBe('true');
    expect(result.err).toBe('info: VULZ-ACME-1 flow: hello\n');
  });

  test('a level above info writes no line for an event, and the db still has it', async () => {
    const root = projectOf({ key: 'ACME' });
    const result = await runChild({ script: CHILD, args: [root, 'on', 'warn'] });

    expect(result.err).toBe('');

    using store = EventStore.open({ root, readonly: true });

    expect(store.read({}).events.length).toBe(1);
  });

  test('winston is only ever imported as a type at the top of the logger', async () => {
    const source = await Bun.file(
      join(import.meta.dir, '..', '..', 'events', 'vulz-logger.ts'),
    ).text();
    const imports = source.split('\n').filter((line) => {
      return /^import .*winston/.test(line);
    });

    expect(imports).toEqual(["import type * as Winston from 'winston';"]);
  });

  test('a hook that cannot write says which event it lost; a cli write rethrows the store error as it was', () => {
    const root = projectOf({ key: 'ACME' });
    const spy = spyOn(EventStore.prototype, 'append').mockImplementation(() => {
      throw new Error('database is locked');
    });
    const input = { type: EventTypes.FLOW, actor: 'a', summary: 'x' } as const;

    try {
      using hook = VulzLogger.open({ root, source: 'claude-hook', console: { use: false } });
      using cli = VulzLogger.open({ root, source: 'cli', console: { use: false } });

      expect(() => {
        return hook.event(input);
      }).toThrow(/database is locked; lost flow [0-9a-f-]+/);
      expect(() => {
        return cli.event(input);
      }).toThrow(/^database is locked$/);
    } finally {
      spy.mockRestore();
    }
  });
});
