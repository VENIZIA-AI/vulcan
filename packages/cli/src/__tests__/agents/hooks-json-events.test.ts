import { describe, expect, test } from 'bun:test';
import { EVENTS_HOOK_NAME, GUARD_HOOK_NAME, GuardHook } from '../../agents/index.ts';
import { AntigravityTools } from '../../hooks/guard-tools.ts';

const entriesOf = (text: string): Record<string, Record<string, unknown>> => JSON.parse(text);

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
      Array.isArray(start) && start.map((hook) => Object.keys(hook).includes('command')),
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
});
