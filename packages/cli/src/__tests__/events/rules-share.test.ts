import { describe, expect, test } from 'bun:test';
import { RulesShare } from '../../events/fold/rules-share.ts';
import { StatedLines } from '../../events/fold/stated-lines.ts';
import type { IEvent } from '../../events/index.ts';
import { EventLog } from '../../events/log.ts';

const line = (opts: { type: 'rules-shown' | 'rules-read' | 'commit'; actor: string }): IEvent => {
  return EventLog.build({
    type: opts.type,
    summary: opts.type === 'rules-shown' ? 'server' : 'get',
    actor: opts.actor,
    source: 'claude-hook',
  });
};

describe('RulesShare.of: per agent, the sessions told to look the rules up and the ones that did', () => {
  test('counts distinct sessions, not lines', () => {
    const events = [
      line({ type: 'rules-shown', actor: 'pnt-1' }),
      line({ type: 'rules-shown', actor: 'pnt-1' }),
      line({ type: 'rules-shown', actor: 'pnt-2' }),
      line({ type: 'rules-read', actor: 'pnt-1' }),
      line({ type: 'rules-read', actor: 'pnt-1' }),
    ];

    expect(RulesShare.of({ events })).toEqual([{ agent: 'claude', shown: 2, read: 1, readers: 1 }]);
  });

  test('the agent is told from the actor: omp: and antigravity:, else Claude Code', () => {
    const events = [
      line({ type: 'rules-shown', actor: 'omp:abcd1234' }),
      line({ type: 'rules-read', actor: 'omp:abcd1234' }),
      line({ type: 'rules-shown', actor: 'omp:efgh5678' }),
      line({ type: 'rules-shown', actor: 'claude:a1b2c3d4' }),
    ];

    expect(RulesShare.of({ events })).toEqual([
      { agent: 'claude', shown: 1, read: 0, readers: 0 },
      { agent: 'omp', shown: 2, read: 1, readers: 1 },
    ]);
  });

  test('a session that read the rules without being told counts in readers, not in read, so read over shown stays at most 1', () => {
    const events = [
      line({ type: 'rules-shown', actor: 'pnt-1' }),
      line({ type: 'rules-read', actor: 'pnt-1' }),
      line({ type: 'rules-read', actor: 'pnt-reader' }),
    ];

    expect(RulesShare.of({ events })).toEqual([{ agent: 'claude', shown: 1, read: 1, readers: 2 }]);
  });

  test('Antigravity has reads and no rules-shown: its row has shown 0, which the page shows as n/a', () => {
    const events = [
      line({ type: 'rules-read', actor: 'antigravity:1234abcd' }),
      line({ type: 'rules-read', actor: 'antigravity:5678efgh' }),
    ];

    expect(RulesShare.of({ events })).toEqual([
      { agent: 'antigravity', shown: 0, read: 0, readers: 2 },
    ]);
  });

  test('other lines and an empty log give no rows', () => {
    expect(RulesShare.of({ events: [] })).toEqual([]);
    expect(RulesShare.of({ events: [line({ type: 'commit', actor: 'pnt-1' })] })).toEqual([]);
  });

  test("the board's fold carries the rows of the days it shows", () => {
    const events = [
      line({ type: 'rules-shown', actor: 'pnt-1' }),
      line({ type: 'rules-read', actor: 'pnt-1' }),
    ];
    const shown = StatedLines.shown({ events, since: Date.now() - 60_000, owner: 'owner' });

    expect(shown.rules).toEqual([{ agent: 'claude', shown: 1, read: 1, readers: 1 }]);
  });
});
