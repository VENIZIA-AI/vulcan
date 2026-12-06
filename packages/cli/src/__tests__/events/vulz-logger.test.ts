import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EventConstants, EventStore, EventTypes, VulzLogger } from '../../events/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const projectOf = (opts: { key?: string } = {}): string =>
  createProject({
    files:
      opts.key === undefined
        ? {}
        : { [EventConstants.MANIFEST_FILE]: JSON.stringify({ project: { key: opts.key } }) },
  });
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
using logger = VulzLogger.open({ root: process.argv[2], source: 'cli', console: use ? { use: true, level } : { use: false } });
logger.event({ type: 'flow', actor: 'a', summary: 'hello', flowId: 'VULZ-ACME-1' });
process.stdout.write(String(VulzLogger.hasLoadedConsole()));`;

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

    const ids = Array.from(
      { length: 300 },
      () => logger.event({ type: EventTypes.FLOW, actor: 'a', summary: 'x' }).id,
    );

    expect(new Set(ids).size).toBe(300);
    expect([...ids].sort()).toEqual(ids);
  });

  test('a project with no key is refused, naming what to run', () => {
    expect(() =>
      VulzLogger.open({ root: projectOf(), source: 'cli', console: { use: false } }),
    ).toThrow('project sync');
  });

  test('it throws when the commit cannot be made', () => {
    const root = projectOf({ key: 'ACME' });

    using logger = VulzLogger.open({ root, source: 'cli', console: { use: false } });

    expect(() =>
      logger.event({
        type: EventTypes.FLOW,
        actor: 'a',
        summary: 'x',
        flowId: 'VULZ-ACME-1',
        now: Number.NaN,
      }),
    ).toThrow();
  });

  test('a hook (console off) never loads winston and writes nothing to the terminal', async () => {
    const root = projectOf({ key: 'ACME' });
    const result = await runChild({ script: CHILD, args: [root, 'off'] });

    expect(result).toEqual({ out: 'false', err: '', code: 0 });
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
    const imports = source.split('\n').filter((line) => /^import .*winston/.test(line));

    expect(imports).toEqual(["import type * as Winston from 'winston';"]);
  });
});
