import { describe, expect, test } from 'bun:test';
import { GUARD_HOOK_NAME, GuardHook } from '../../agents/index.ts';

const parse = (text: string): Record<string, unknown> => {
  return JSON.parse(text);
};

/** The entry of a user that agy 1.5.25 refuses: SessionStart is a flat list of command hooks, a matcher group there is not one. */
const BAD_SESSION_START = {
  'my-start': { SessionStart: [{ matcher: '.*', hooks: [{ type: 'command', command: 'true' }] }] },
};

/** The file as sync leaves it: the entry of VULCAN is in it, and problems are only reported then. */
const withOwn = (hooks: Record<string, unknown>): string => {
  return JSON.stringify({ ...hooks, [GUARD_HOOK_NAME]: {} });
};

const FLAT_SESSION_START = {
  'my-start': {
    SessionStart: [{ type: 'command', command: 'true' }],
    Stop: [{ type: 'command', command: 'true' }],
  },
};

describe('a hooks file Antigravity would ignore as a whole', () => {
  test('problems names the entry and the event of a SessionStart or Stop that is not a command hook', () => {
    const problems = GuardHook.problems({ text: withOwn(BAD_SESSION_START) });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('"my-start"');
    expect(problems[0]).toContain('SessionStart[0]');
    expect(problems[0]).toContain("must specify 'command'");
    expect(
      GuardHook.problems({
        text: withOwn({
          'my-stop': {
            Stop: [
              { matcher: '.*', hooks: [] },
              { type: 'command', command: 'true' },
            ],
          },
        }),
      }),
    ).toHaveLength(1);
  });

  test('a flat SessionStart and Stop, a PreToolUse group, an empty or unreadable file have no problem', () => {
    expect(GuardHook.problems({ text: withOwn(FLAT_SESSION_START) })).toEqual([]);

    const own = GuardHook.merge({ text: undefined });

    expect(own.ok && GuardHook.problems({ text: own.text })).toEqual([]);
    expect(GuardHook.problems({ text: '' })).toEqual([]);
    expect(GuardHook.problems({ text: '{ not json' })).toEqual([]);
  });

  test('merge writes the entry beside one that makes agy ignore the file, and reports which', () => {
    const merged = GuardHook.merge({ text: JSON.stringify(BAD_SESSION_START) });

    expect(merged.ok && merged.changed).toBe(true);
    expect(merged.ok && merged.problems.join()).toContain('SessionStart[0]');
    expect(merged.ok && Object.keys(parse(merged.text))).toContain(GUARD_HOOK_NAME);

    const clean = GuardHook.merge({ text: JSON.stringify(FLAT_SESSION_START) });

    expect(clean.ok && clean.problems).toEqual([]);
  });

  test('an empty command is a problem, and a file without the entry of VULCAN reports none', () => {
    const empty = { 'my-start': { Stop: [{ type: 'command', command: '' }] } };

    expect(GuardHook.problems({ text: JSON.stringify(empty) })).toEqual([]);
    expect(GuardHook.problems({ text: withOwn(empty) })).toHaveLength(1);
  });

  test('a broken entry under the key of VULCAN is replaced, not refused', () => {
    const text = JSON.stringify({
      [GUARD_HOOK_NAME]: { SessionStart: [{ matcher: '.*', hooks: [] }] },
    });
    const merged = GuardHook.merge({ text });

    expect(merged.ok && merged.changed).toBe(true);
  });
});

describe('GuardHook.merge', () => {
  test('creates the file with one PreToolUse hook on the tools the guards cover', () => {
    const merged = GuardHook.merge({ text: undefined });

    expect(merged.ok).toBe(true);

    if (!merged.ok) {
      return;
    }

    expect(merged.changed).toBe(true);

    const entry = parse(merged.text)[GUARD_HOOK_NAME] as {
      PreToolUse: {
        matcher: string;
        hooks: { type: string; command: string; timeout: number }[];
      }[];
    };

    expect(Object.keys(parse(merged.text))).toEqual([GUARD_HOOK_NAME]);
    // Every tool reaches the guards: one the guards have not seen asks (a renamed tool must never go quiet).
    expect(entry.PreToolUse[0]?.matcher).toBe('.*');
    expect(entry.PreToolUse[0]?.hooks[0]?.type).toBe('command');
    expect(entry.PreToolUse[0]?.hooks[0]?.command).toContain('antigravity-guards.ts');
    expect(entry.PreToolUse[0]?.hooks[0]?.timeout).toBe(60);
  });

  test('keeps the hooks of the user and is idempotent', () => {
    const mine = { 'my-linter': { PostToolUse: [{ matcher: 'run_command', hooks: [] }] } };
    const first = GuardHook.merge({ text: JSON.stringify(mine) });

    if (!first.ok) {
      throw new Error(first.reason);
    }

    expect(first.changed).toBe(true);
    expect(Object.keys(parse(first.text))).toEqual(['my-linter', GUARD_HOOK_NAME]);
    expect(parse(first.text)['my-linter']).toEqual(mine['my-linter']);

    const second = GuardHook.merge({ text: first.text });

    expect(second.ok && second.changed).toBe(false);
  });

  test('replaces an out-of-date entry of its own', () => {
    const old = JSON.stringify({ [GUARD_HOOK_NAME]: { PreToolUse: [] } });
    const merged = GuardHook.merge({ text: old });

    expect(merged.ok && merged.changed).toBe(true);
  });

  test('a file that is not a JSON object is left as it is, with the reason', () => {
    for (const text of ['{ not json', '[]', '"text"', '42']) {
      const merged = GuardHook.merge({ text });

      expect(merged.ok, text).toBe(false);
    }
  });

  test('an empty file is treated as no file', () => {
    expect(GuardHook.merge({ text: '  \n' }).ok).toBe(true);
  });
});

describe('GuardHook.remove', () => {
  test('takes its entry out and keeps the others', () => {
    const text = JSON.stringify({ 'my-linter': {}, [GUARD_HOOK_NAME]: {} });
    const removed = GuardHook.remove({ text });

    expect(
      removed.ok && removed.outcome === 'removed' ? parse(removed.text ?? '{}') : undefined,
    ).toEqual({
      'my-linter': {},
    });
  });

  test('says there is no text left when nothing else was in the file', () => {
    const removed = GuardHook.remove({ text: JSON.stringify({ [GUARD_HOOK_NAME]: {} }) });

    expect(removed).toEqual({ ok: true, outcome: 'removed', text: undefined });
  });

  test('is absent when the entry is not there, and refuses a file that is not JSON', () => {
    expect(GuardHook.remove({ text: JSON.stringify({ other: {} }) })).toEqual({
      ok: true,
      outcome: 'absent',
    });
    expect(GuardHook.remove({ text: 'nope' }).ok).toBe(false);
  });
});
