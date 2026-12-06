import { describe, expect, test } from 'bun:test';
import type { IBoardData } from '../../../board/common/index.ts';
import type { IFlowAgent, IFoldedFlow } from '../../../events/fold/types.ts';
import { BoardLanguages } from '../../../board/ui/common/constants.ts';
import type { TBoardViewEvent } from '../../../board/ui/common/types.ts';
import { DICTIONARY } from '../../../board/ui/i18n/dictionary.ts';
import { BoardI18n } from '../../../board/ui/i18n/translate.ts';
import { BoardLatest } from '../../../board/ui/state/latest.ts';
import { BoardTime } from '../../../board/ui/state/time.ts';
import { BoardView } from '../../../board/ui/state/view.ts';
import { BoardWork } from '../../../board/ui/state/work.ts';

const en = (key: string): string => BoardI18n.translate({ language: BoardLanguages.EN, key });
const line = (opts: Partial<TBoardViewEvent>): TBoardViewEvent => ({
  id: 'a',
  flowId: 'F-1',
  ts: '2026-11-03T10:00:00.000Z',
  action: 'note',
  actor: 'ana',
  summary: 'did it',
  source: 'cli',
  ...opts,
});
const agent = (opts: Partial<IFlowAgent>): IFlowAgent => ({
  name: 'x',
  state: 'idle',
  current: '',
  since: '2026-11-03T10:00:00.000Z',
  checkedAt: '2026-11-03T10:00:00.000Z',
  ...opts,
});
const data = (opts: Partial<IBoardData>): IBoardData => ({
  title: 't',
  owner: 'Ana',
  key: 'k',
  shapes: {},
  generatedAt: '2026-11-03T10:00:00.000Z',
  since: '2026-10-27T10:00:00.000Z',
  flows: [],
  decisions: {},
  agents: {},
  sources: [],
  ...opts,
});

describe('BoardI18n', () => {
  test('English translates a Vietnamese source text, Vietnamese keeps it, and a key with no entry is itself', () => {
    expect(en('Chờ anh')).toBe('Waiting on you');
    expect(BoardI18n.translate({ language: BoardLanguages.VI, key: 'Chờ anh' })).toBe('Chờ anh');
    expect(BoardI18n.translate({ language: BoardLanguages.VI, key: 'st.ask' })).toBe('Cần anh');
    expect(en('no such key')).toBe('no such key');
  });
});

describe('BoardTime', () => {
  const now = Date.parse('2026-11-03T12:00:00.000Z');
  const ago = (iso: string): string => BoardTime.ago({ iso, now, translate: en });

  test('ago says just now, minutes, hours with minutes, and days', () => {
    expect(ago('2026-11-03T11:59:40.000Z')).toBe('just now');
    expect(ago('2026-11-03T11:15:00.000Z')).toBe('45 min');
    expect(ago('2026-11-03T09:30:00.000Z')).toBe('2 h 30 min');
    expect(ago('2026-11-01T12:00:00.000Z')).toBe('2 d');
  });

  test('a time that is not one is --:--, and an estimated source is approximate', () => {
    expect(BoardTime.clock({ iso: 'soon' })).toBe('--:--');
    expect(BoardTime.isApproximate({ source: 'git (ước lượng)' })).toBe(true);
    expect(BoardTime.isApproximate({ source: 'cli' })).toBe(false);
    expect(BoardTime.isApproximate({})).toBe(false);
  });
});

describe('a stated question on an agent card', () => {
  test('its time is when it was stated, not the time of the oldest line kept', () => {
    const stated = '2026-10-01T10:00:00.000Z';
    const kept = line({ id: 'k', action: 'flow', isTitle: true, ts: '2026-10-20T10:00:00.000Z' });
    const board = data({
      flows: [
        {
          id: 'F-1',
          title: 't',
          named: true,
          state: 'ask',
          closed: false,
          holder: 'Ana',
          lastId: 'k',
          askId: 'k',
          next: 'A or B?',
          said: { state: 'ask', by: 'ana', at: stated },
          ciRuns: 0,
          reviewRounds: 0,
          events: [kept],
        },
      ],
    });
    const flows = BoardView.flowsOf({ data: board, showAll: false, lastSeen: stated });
    const [row] = BoardView.rowsOf({
      data: board,
      flows,
      events: BoardView.eventsOf({ data: board, showAll: false }),
      translate: en,
      now: Date.parse('2026-10-28T10:00:00.000Z'),
    });

    expect(row).toMatchObject({ n: 'ana', ask: 'A or B?', ts: stated });
  });

  test('a time the log read as out of range is not shown as an age, in either place', () => {
    const said = { state: 'ask' as const, by: 'ana', at: '1969-12-31T23:59:59.999Z' };
    const kept = line({ id: 'k', action: 'flow', isTitle: true, ts: '2026-10-20T10:00:00.000Z' });
    const flow: IFoldedFlow = {
      id: 'F-1',
      title: 't',
      named: true,
      state: 'ask',
      closed: false,
      holder: 'Ana',
      lastId: 'k',
      askId: 'k',
      next: 'A or B?',
      said,
      ciRuns: 0,
      reviewRounds: 0,
      events: [kept],
    };
    const now = Date.parse('2026-10-28T10:00:00.000Z');
    const board = data({ flows: [flow] });
    const flows = BoardView.flowsOf({ data: board, showAll: false, lastSeen: said.at });
    const [row] = BoardView.rowsOf({
      data: board,
      flows,
      events: BoardView.eventsOf({ data: board, showAll: false }),
      translate: en,
      now,
    });

    expect(row).toMatchObject({ n: 'ana', ask: 'A or B?', ts: null });
    expect(BoardWork.saidNote({ flow, now, t: en })).toBe('ana');
  });
});

describe('BoardLatest', () => {
  const said = (opts: Partial<TBoardViewEvent>): string =>
    BoardLatest.textOf({ event: line(opts), translate: en });

  test('a message says who it came from or went to', () => {
    expect(said({ action: 'msg', incoming: true, from: 'bo' })).toBe(
      `ana ${en('lt.gotFrom')} bo: did it`,
    );
    expect(said({ action: 'msg', incoming: true })).toBe(`ana ${en('lt.got')}: did it`);
    expect(said({ action: 'msg', to: 'bo' })).toBe(`ana ${en('lt.msgTo')} bo: did it`);
  });

  test('a decision says what was decided, an ask says it waits, and no summary adds no colon', () => {
    expect(said({ action: 'decision', choice: 'approve' })).toBe(`ana ${en('lt.approve')}: did it`);
    expect(said({ needsOwner: true })).toBe(`ana ${en('lt.ask')}: did it`);
    expect(said({ summary: '' })).toBe(`ana ${en('lt.note')}`);
  });
});

describe('BoardView', () => {
  const now = Date.parse('2026-11-03T10:05:00.000Z');
  const none = { translate: en, now };

  test('no data gives no flows, no lines and no rows', () => {
    const empty = data({});
    const flows = BoardView.flowsOf({ data: empty, showAll: false, lastSeen: '' });
    const events = BoardView.eventsOf({ data: empty, showAll: false });

    expect(flows).toEqual([]);
    expect(events).toEqual([]);
    expect(BoardView.rowsOf({ data: empty, flows, events, ...none })).toEqual([]);
  });

  test('the rows leave out the owner, CI and reviewers, and an idle agent says it is idle', () => {
    const agents = {
      Ana: agent({}),
      CI: agent({}),
      reviewer: agent({}),
      bo: agent({ current: 'tidy' }),
    };
    const board = data({ agents });
    const rows = BoardView.rowsOf({ data: board, flows: [], events: [], ...none });

    expect(rows.map((row) => [row.n, row.st, row.text])).toEqual([
      ['bo', 'idle', `${en('rảnh · ')}tidy`],
    ]);
  });

  test('working needs a line in the last half hour: a quiet agent is idle whatever its record says', () => {
    const agents = {
      fresh: agent({ state: 'working', checkedAt: '2026-11-03T10:00:00.000Z' }),
      quiet: agent({ state: 'working', checkedAt: '2026-11-03T08:00:00.000Z' }),
    };
    const rows = BoardView.rowsOf({ data: data({ agents }), flows: [], events: [], ...none });

    expect(rows.map((row) => [row.n, row.st])).toEqual([
      ['fresh', 'working'],
      ['quiet', 'idle'],
    ]);
    expect(rows[1].lastAt).toBe('2026-11-03T08:00:00.000Z');
  });

  test('a roster and lanes leave nobody out: every agent has a row, the roster first', () => {
    const agents = { bo: agent({}), cy: agent({}), dee: agent({}) };
    const board = data({ agents, roster: ['dee'], lanes: { cy: 'dee' } });
    const rows = BoardView.rowsOf({ data: board, flows: [], events: [], ...none });

    expect(rows.map((row) => row.n)).toEqual(['dee', 'bo', 'cy']);
  });

  test('an actor of the lines with no record of its own still has a row', () => {
    const board = data({ agents: {}, roster: ['bo'] });
    const lines = [line({ actor: 'cy' }), line({ id: 'b', actor: 'dee' })];
    const rows = BoardView.rowsOf({ data: board, flows: [], events: lines, ...none });

    expect(rows.map((row) => row.n)).toEqual(['cy', 'dee']);
  });
});

describe('the dictionary', () => {
  test('every id of the Vietnamese overrides has an English text, and none maps to itself', () => {
    const ids = Object.keys(DICTIONARY.vi);

    expect(ids.length).toBeGreaterThan(50);
    expect(ids.filter((id) => !(id in DICTIONARY.en))).toEqual([]);
    expect(Object.entries(DICTIONARY.vi).filter(([key, text]) => key === text)).toEqual([]);
  });
});

describe('the flow an agent row names', () => {
  const flowOf = (opts: { id: string; events: TBoardViewEvent[] }): IFoldedFlow => ({
    id: opts.id,
    title: opts.id,
    named: true,
    state: 'done',
    closed: true,
    holder: 'Ana',
    lastId: opts.events.at(-1)?.id ?? '',
    ciRuns: 0,
    reviewRounds: 0,
    events: opts.events,
  });

  const rowOf = (opts: { flows: IFoldedFlow[]; now: string }) => {
    const board = data({ flows: opts.flows });
    const [row] = BoardView.rowsOf({
      data: board,
      flows: BoardView.flowsOf({ data: board, showAll: false, lastSeen: opts.now }),
      events: BoardView.eventsOf({ data: board, showAll: false }),
      translate: en,
      now: Date.parse(opts.now),
    });

    return row;
  };

  test('an agent whose newest line is in an old flow, outside the active gap, names no flow', () => {
    const old = line({ id: 'o', flowId: 'F-106', ts: '2026-11-03T01:00:00.000Z' });

    expect(
      rowOf({ flows: [flowOf({ id: 'F-106', events: [old] })], now: '2026-11-03T12:00:00.000Z' })
        ?.flow,
    ).toBeNull();
  });

  test("a recent newest line names its flow, unless someone else wrote that flow's newest line", () => {
    const mine = line({ id: 'm', flowId: 'F-7', ts: '2026-11-03T11:50:00.000Z' });
    const theirs = line({ id: 't', flowId: 'F-7', actor: 'bo', ts: '2026-11-03T11:55:00.000Z' });
    const now = '2026-11-03T12:00:00.000Z';

    expect(rowOf({ flows: [flowOf({ id: 'F-7', events: [mine] })], now })?.flow).toBe('F-7');
    expect(rowOf({ flows: [flowOf({ id: 'F-7', events: [mine, theirs] })], now })?.flow).toBeNull();
  });
});

describe('the new lines by entry type', () => {
  test('flow, note, decision, msg and review lines have their own type; the rest is other; the parts add up to the total', () => {
    const kinds = ['flow', 'note', 'note', 'decision', 'msg', 'review', 'commit', 'ci'];
    const events = kinds.map((kind, index) =>
      line({ id: String(index), action: kind, ts: `2026-11-03T10:0${index}:00.000Z` }),
    );
    const old = line({ id: 'old', action: 'note', ts: '2026-11-03T09:00:00.000Z' });
    const flow: IFoldedFlow = {
      id: 'F-1',
      title: 't',
      named: true,
      state: 'doing',
      closed: false,
      holder: 'ana',
      lastId: '7',
      ciRuns: 0,
      reviewRounds: 0,
      events: [old, ...events],
    };
    const board = data({ flows: [flow] });
    const views = BoardView.flowsOf({
      data: board,
      showAll: false,
      lastSeen: '2026-11-03T09:30:00.000Z',
    });
    const entries = BoardView.newByEntry({ views, lastSeen: '2026-11-03T09:30:00.000Z' });

    expect(entries).toEqual([
      { entryType: 'flows', count: 1 },
      { entryType: 'notes', count: 2 },
      { entryType: 'decisions', count: 1 },
      { entryType: 'comments', count: 2 },
      { entryType: 'other', count: 2 },
    ]);
    expect(entries.reduce((sum, entry) => sum + entry.count, 0)).toBe(views[0]?.newCount);
  });
});
