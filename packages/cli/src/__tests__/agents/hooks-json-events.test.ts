import { afterAll, describe, expect, test } from 'bun:test';
import { createProject, removeProjects } from '../helpers/project.helper.ts';

afterAll(removeProjects);

import { EVENTS_HOOK_NAME, GUARD_HOOK_NAME, GuardHook } from '../../agents/index.ts';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AntigravityTools } from '../../hooks/guard-tools.ts';

const entriesOf = (text: string): Record<string, Record<string, unknown>> => {
  return JSON.parse(text);
};

const merged = (opts: { text?: string; hasEvents?: boolean; hooksFolder?: string }) => {
  const result = GuardHook.merge({
    text: opts.text,
    ...(opts.hasEvents === undefined ? {} : { hasEvents: opts.hasEvents }),
    ...(opts.hooksFolder === undefined ? {} : { hooksFolder: opts.hooksFolder }),
  });

  if (!result.ok) {
    throw new Error(result.reason);
  }

  return result;
};

describe('the events entry of the Antigravity hooks file', () => {
  test('without events.hooks.use there is no events entry', () => {
    expect(Object.keys(entriesOf(merged({}).text))).toEqual([GUARD_HOOK_NAME]);
  });

  test('with it the entry has a flat SessionStart (events and board line) and one grouped PostToolUse', () => {
    const entry = entriesOf(merged({ hasEvents: true }).text)[EVENTS_HOOK_NAME] ?? {};
    const start = entry.SessionStart;
    const post = entry.PostToolUse;

    expect(
      Array.isArray(start) &&
        start.map((hook) => {
          return Object.keys(hook).includes('command');
        }),
    ).toEqual([true, true]);
    expect(JSON.stringify(start)).toContain('event.ts');
    expect(JSON.stringify(start)).toContain('board-context.ts');
    expect(JSON.stringify(start)).toContain('antigravity');
    expect(Array.isArray(post) && post).toHaveLength(1);
    expect(entry.Stop).toBeUndefined();
    expect(entry.UserPromptSubmit).toBeUndefined();
  });

  test('the PostToolUse matcher is built from the one list of tools', () => {
    const entry = entriesOf(merged({ hasEvents: true }).text)[EVENTS_HOOK_NAME] ?? {};
    const post: unknown = entry.PostToolUse;
    const matcher = Array.isArray(post) ? post[0]?.matcher : undefined;

    expect(matcher).toBe(AntigravityTools.EVENT_TOOLS.join('|'));
    expect(matcher).toContain(AntigravityTools.SEND_MESSAGE);
    expect(matcher).toContain(AntigravityTools.INVOKE_SUBAGENT);
  });

  test('the commands fail open and run the installed package from .agents', () => {
    const text = JSON.stringify(entriesOf(merged({ hasEvents: true }).text)[EVENTS_HOOK_NAME]);

    expect(text).toContain('../node_modules/@venizia/vulcan/base/hooks/event.ts');
    expect(text).toContain('exit 0');
  });

  test('is idempotent, and turning events off takes the entry out and says changed', () => {
    const on = merged({ hasEvents: true });
    const again = merged({ text: on.text, hasEvents: true });
    const off = merged({ text: on.text, hasEvents: false });

    expect(again.changed).toBe(false);
    expect(off.changed).toBe(true);
    expect(Object.keys(entriesOf(off.text))).toEqual([GUARD_HOOK_NAME]);
  });

  test('the hooks of the user stay, and a user entry that makes agy ignore the file is reported with the events entry written', () => {
    const bad = JSON.stringify({
      mine: { SessionStart: [{ matcher: '.*', hooks: [] }] },
    });
    const result = merged({ text: bad, hasEvents: true });

    expect(Object.keys(entriesOf(result.text))).toEqual([
      'mine',
      GUARD_HOOK_NAME,
      EVENTS_HOOK_NAME,
    ]);
    expect(result.problems.join()).toContain('"mine"');
  });

  test('a SessionStart of the events entry that is not a command hook is a problem', () => {
    const broken = JSON.stringify({
      [EVENTS_HOOK_NAME]: { SessionStart: [{ matcher: '.*', hooks: [] }] },
    });

    expect(GuardHook.problems({ text: broken }).join()).toContain(`"${EVENTS_HOOK_NAME}"`);
  });

  test('remove takes both entries out and keeps the others; a file with only the events entry is not absent', () => {
    const both = merged({ text: JSON.stringify({ mine: {} }), hasEvents: true }).text;
    const removed = GuardHook.remove({ text: both });
    const onlyEvents = GuardHook.remove({ text: JSON.stringify({ [EVENTS_HOOK_NAME]: {} }) });

    expect(
      removed.ok && 'text' in removed && removed.text && Object.keys(entriesOf(removed.text)),
    ).toEqual(['mine']);
    expect(onlyEvents.ok && onlyEvents.outcome).toBe('removed');
  });

  test('with agent.hooksFolder the commands run from the hooks folder', () => {
    const text = JSON.stringify(
      entriesOf(merged({ hasEvents: true, hooksFolder: '.agents/guard' }).text)[EVENTS_HOOK_NAME],
    );

    expect(text).toContain('.agents/guard');
  });

  test('the file with both keys has no problem for agy', () => {
    expect(GuardHook.problems({ text: merged({ hasEvents: true }).text })).toEqual([]);
  });

  test('a flat PreInvocation that is a matcher group, and a grouped PostToolUse that is flat, are problems', () => {
    const problems = GuardHook.problems({
      text: JSON.stringify({
        [GUARD_HOOK_NAME]: {},
        mine: {
          PreInvocation: [{ matcher: '*', hooks: [] }],
          PostToolUse: [{ type: 'command', command: 'true' }],
        },
      }),
    });

    expect(problems).toHaveLength(2);
    expect(problems.join()).toContain('PreInvocation[0]');
    expect(problems.join()).toContain('PostToolUse[0]');
  });
});

const BUN_DIR = dirname(process.execPath);

describe('the events wrapper fails open', () => {
  const commands = (): string[] => {
    const entry = entriesOf(merged({ hasEvents: true }).text)[EVENTS_HOOK_NAME] ?? {};
    const found: string[] = [];

    JSON.stringify(entry, (_key, value) => {
      if (typeof value === 'object' && value !== null && 'command' in value) {
        found.push(String(value.command));
      }

      return value;
    });

    return found;
  };

  const runIn = (opts: { command: string; withPackage: boolean; path: string }) => {
    const hooks = 'node_modules/@venizia/vulcan/base/hooks';
    const root = createProject({
      files: opts.withPackage
        ? {
            [`${hooks}/event.ts`]: 'process.exit(3);',
            [`${hooks}/board-context.ts`]: 'process.exit(3);',
          }
        : {},
    });
    const agents = join(root, '.agents');

    mkdirSync(agents, { recursive: true });

    const result = Bun.spawnSync({
      cmd: ['sh', '-c', opts.command],
      cwd: agents,
      env: { PATH: opts.path },
      stdin: new TextEncoder().encode('{}'),
      stdout: 'pipe',
      stderr: 'pipe',
    });

    return { code: result.exitCode, out: result.stdout.toString() };
  };

  test('with the package missing: exit 0 and no output', () => {
    const hookCommands = commands();

    for (const command of hookCommands) {
      expect(runIn({ command, withPackage: false, path: `${BUN_DIR}:/usr/bin:/bin` })).toEqual({
        code: 0,
        out: '',
      });
    }
  });

  test('with bun missing from the path: exit 0 and no output', () => {
    const hookCommands = commands();

    for (const command of hookCommands) {
      expect(runIn({ command, withPackage: true, path: '/usr/bin:/bin' })).toEqual({
        code: 0,
        out: '',
      });
    }
  });

  test('with a script that crashes: exit 0 and no output', () => {
    const hookCommands = commands();

    for (const command of hookCommands) {
      expect(runIn({ command, withPackage: true, path: `${BUN_DIR}:/usr/bin:/bin` })).toEqual({
        code: 0,
        out: '',
      });
    }
  });
});
