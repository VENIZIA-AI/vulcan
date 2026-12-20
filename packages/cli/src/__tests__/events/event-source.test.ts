import { Spawn } from '@venizia/dev-configs/testing';
import { afterAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { EventInput } from '../../events/event-input.ts';
import { EventHook, EventStore, FlowState } from '../../events/index.ts';
import { RulesBeforeEdit } from '../../hooks/rules-before-edit.ts';
import { RulesLookups } from '../../rules/common/index.ts';
import { createProject, removeProjects } from '../helpers/project.helper.ts';
import { wire } from './wire.helper.ts';

afterAll(removeProjects);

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

const sourcesOf = (opts: { root: string }): string[] => {
  return EventStore.readAll({ root: opts.root }).events.map((event) => {
    return event.source;
  });
};

describe('EventInput names the hook that wrote the line', () => {
  test('Claude Code names none, so the default stands', () => {
    const parsed = EventInput.parse({
      agent: 'claude',
      text: JSON.stringify(wire({ hookEventName: 'SessionStart' })),
      hookCwd: '/h',
    });

    expect(parsed?.source).toBeUndefined();
  });

  test('Antigravity is antigravity-hook', () => {
    const parsed = EventInput.parse({
      agent: 'antigravity',
      text: JSON.stringify({ hookEventName: 'SessionStart', conversationId: SESSION }),
      hookCwd: '/h',
    });

    expect(parsed?.source).toBe('antigravity-hook');
  });

  test('omp is omp-hook', () => {
    const parsed = EventInput.parse({
      agent: 'omp',
      text: JSON.stringify({ event: 'session_start', sessionId: SESSION }),
      hookCwd: '/h',
    });

    expect(parsed?.source).toBe('omp-hook');
  });
});

describe('EventHook.run writes the source it is given', () => {
  const start = (opts: { root: string; source?: 'omp-hook' | 'antigravity-hook' }) => {
    return EventHook.run({
      root: opts.root,
      input: wire({ hookEventName: 'SessionStart', sessionId: SESSION, cwd: opts.root }),
      env: { VULCAN_ACTOR: 'omp:abcdef12' },
      ...(opts.source === undefined ? {} : { source: opts.source }),
    });
  };

  test('a session start of omp is an omp-hook line', () => {
    const root = project();

    start({ root, source: 'omp-hook' });
    expect(sourcesOf({ root })).toEqual(['omp-hook']);
  });

  test('a session start of Antigravity is an antigravity-hook line', () => {
    const root = project();

    start({ root, source: 'antigravity-hook' });
    expect(sourcesOf({ root })).toEqual(['antigravity-hook']);
  });

  test('with no source it is a claude-hook line', () => {
    const root = project();

    start({ root });
    expect(sourcesOf({ root })).toEqual(['claude-hook']);
  });

  test('a rules lookup of omp is an omp-hook line', () => {
    const root = project();

    EventHook.run({
      root,
      input: wire({ toolName: 'Bash', sessionId: SESSION, cwd: root }),
      env: { VULCAN_ACTOR: 'omp:abcdef12' },
      lookup: RulesLookups.GET,
      source: 'omp-hook',
    });
    expect(sourcesOf({ root })).toEqual(['omp-hook']);
  });
});

describe('RulesBeforeEdit.decide writes the source it is given', () => {
  test('the rules-shown line of omp is an omp-hook line', () => {
    const root = project();

    RulesBeforeEdit.decide({
      root,
      input: wire({
        toolName: 'Write',
        toolInput: { filePath: `${root}/src/__tests__/a.test.ts` },
        sessionId: SESSION,
      }),
      env: { VULCAN_ACTOR: 'omp:abcdef12' },
      source: 'omp-hook',
    });
    expect(sourcesOf({ root })).toEqual(['omp-hook']);
  });
});

describe('the hook script names the hook of the agent it is run for', () => {
  const SCRIPT = join(import.meta.dir, '..', '..', '..', 'base', 'hooks', 'event.ts');

  const run = (opts: { root: string; agent: string; input: object }) => {
    return Spawn.syncBounded({
      cmd: [process.execPath, SCRIPT, opts.agent],
      cwd: opts.root,
      env: { ...process.env, VULCAN_ACTOR: '' },
      stdin: new TextEncoder().encode(JSON.stringify(opts.input)),
      stdout: 'pipe',
      stderr: 'pipe',
    });
  };

  test('antigravity writes an antigravity-hook line', () => {
    const root = project();
    const result = run({
      root,
      agent: 'antigravity',
      input: { hookEventName: 'SessionStart', conversationId: SESSION, cwd: root },
    });

    expect(result.exitCode).toBe(0);
    expect(sourcesOf({ root })).toEqual(['antigravity-hook']);
  });

  test('omp writes an omp-hook line', () => {
    const root = project();
    const result = run({
      root,
      agent: 'omp',
      input: { event: 'session_start', sessionId: SESSION, cwd: root },
    });

    expect(result.exitCode).toBe(0);
    expect(sourcesOf({ root })).toEqual(['omp-hook']);
  });

  test('a pull request opened by omp is an omp-hook line, not a claude-hook one', () => {
    const root = project();

    EventHook.run({
      root,
      input: wire({ toolName: 'Bash', sessionId: SESSION, cwd: root }),
      env: { VULCAN_ACTOR: 'omp:abcdef12' },
      activity: 'pr-open',
      isOver: FlowState.isOver,
      source: 'omp-hook',
    });

    const sources = sourcesOf({ root });

    expect(sources.length).toBeGreaterThan(0);
    expect(new Set(sources)).toEqual(new Set(['omp-hook']));
  });
});
