import { describe, expect, test } from 'bun:test';
import { line, sampleLines } from '../../../cli/src/__tests__/helpers/log-lines.helper.ts';
import { FlowFold } from '../../../cli/src/events/fold/fold.ts';
import { StatedLines } from '../../../cli/src/events/fold/stated-lines.ts';
import type { IFlowEvent } from '../../../cli/src/events/fold/types.ts';
import { BoardGithub } from '../hosts/github.ts';

/** Who an ask waits on: a name that is nobody's default, to show the fold takes it as an input. */
const OWNER = 'Ana';

const fold = (opts: { lines?: ReturnType<typeof sampleLines>; extra?: IFlowEvent[] }) => {
  const log = FlowFold.fromLog({ events: opts.lines ?? [] });

  return {
    ...FlowFold.fold({ events: [...log.events, ...(opts.extra ?? [])], owner: OWNER }),
    agents: log.agents,
  };
};

const flowOf = (opts: {
  id: string;
  lines?: ReturnType<typeof sampleLines>;
  extra?: IFlowEvent[];
}) => {
  const found = fold(opts).flows.find((flow) => {
    return flow.id === opts.id;
  });

  if (found === undefined) {
    throw new Error(`no flow ${opts.id}`);
  }

  return found;
};

/** Pull request 70, on branch feature/F-9-board: opened, CI red then green, one round of changes requested, then approved. */
const PR_JSON = {
  number: 70,
  title: 'vulcan board show',
  author: { login: 'pnt-vulcan-1' },
  headRefName: 'feature/F-9-board',
  body: 'The board.\n\nFlow: F-9',
  createdAt: '2026-11-03T09:00:00Z',
  updatedAt: '2026-11-03T11:00:00Z',
  mergedAt: null,
  closedAt: null,
  state: 'OPEN',
  url: 'https://github.com/VENIZIA-AI/vulcan/pull/70',
  reviews: [
    {
      author: { login: 'reviewer-1' },
      state: 'CHANGES_REQUESTED',
      submittedAt: '2026-11-03T09:30:00Z',
    },
    { author: { login: 'reviewer-1' }, state: 'APPROVED', submittedAt: '2026-11-03T10:30:00Z' },
  ],
  statusCheckRollup: [
    {
      name: 'Build, test and lint',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      completedAt: '2026-11-03T09:10:00Z',
      detailsUrl: 'https://github.com/VENIZIA-AI/vulcan/actions/runs/1',
    },
    {
      name: 'Source gates',
      status: 'COMPLETED',
      conclusion: 'SUCCESS',
      completedAt: '2026-11-03T09:12:00Z',
      detailsUrl: 'https://github.com/VENIZIA-AI/vulcan/actions/runs/1',
    },
    {
      name: 'Still running',
      status: 'IN_PROGRESS',
      conclusion: '',
      startedAt: '2026-11-03T09:13:00Z',
    },
  ],
};

describe('FlowFold.fromLog', () => {
  test('commit, pr, msg, needs-owner and decision become the lines the page draws; sessions are plumbing lines', () => {
    const { events } = FlowFold.fromLog({ events: sampleLines() });
    const kinds = events.map((event) => {
      return `${event.flowId}:${event.action}`;
    });

    expect(kinds).toContain('F-1:commit');
    expect(kinds).toContain('F-1:pr');
    expect(kinds).toContain('F-1:msg');
    expect(kinds).toContain('F-2:note');
    expect(kinds).toContain('F-3:decision');
    expect(kinds).toContain('F-4:merge');
    expect(
      kinds.some((entry) => {
        return entry.includes('session');
      }),
    ).toBe(false);
    expect(
      events.find((event) => {
        return event.action === 'pr' && event.flowId === 'F-1';
      }),
    ).toMatchObject({
      ref: { pr: 662 },
    });
    expect(
      events.find((event) => {
        return event.action === 'merge';
      }),
    ).toMatchObject({
      status: 'done',
      ref: { pr: 666 },
    });
    expect(
      events.find((event) => {
        return event.needsOwner;
      }),
    ).toMatchObject({
      flowId: 'F-2',
      needsOwner: true,
    });
  });

  test('the recipient of a message is the to: part of its ref', () => {
    const { events } = FlowFold.fromLog({ events: sampleLines() });

    expect(
      events.find((event) => {
        return event.action === 'msg';
      }),
    ).toMatchObject({
      to: 'veni-forge',
      actor: 'pnt-vulcan-1',
    });
  });

  test('a line with no flow is in Unsorted', () => {
    const { events } = FlowFold.fromLog({ events: sampleLines() });

    expect(
      events.find((event) => {
        return event.summary === 'fix a typo in the docs';
      })?.flowId,
    ).toBe('Unsorted');
  });

  test('a session line only moves an agent: start is working, stop is idle, the last work line is what it does', () => {
    const { agents } = FlowFold.fromLog({ events: sampleLines() });

    expect(agents['pnt-vulcan-1']).toMatchObject({
      state: 'idle',
      current: 'fix a typo in the docs',
    });
    expect(agents['pnt-ignis-1']).toMatchObject({ state: 'working', name: 'pnt-ignis-1' });
    expect(agents['veni-forge'].state).toBe('working');
  });
});

describe('FlowFold.fold: state', () => {
  test('an ask nobody answered is Needs you, held by the owner', () => {
    const flow = flowOf({ id: 'F-2', lines: sampleLines() });

    expect(flow).toMatchObject({ state: 'ask', holder: 'Ana', title: 'pagination cursor design' });
    expect(flow.askId).toBeDefined();
  });

  test('a later decision answers it; the flow runs again', () => {
    expect(flowOf({ id: 'F-3', lines: sampleLines() })).toMatchObject({
      state: 'doing',
      holder: 'pnt-ardor-1',
    });
  });

  test('a decision alone answers it, with no work after it', () => {
    const lines = [
      line({
        minute: 0,
        kind: 'needs-owner',
        actor: 'pnt-ignis-1',
        flow: 'F-7',
        summary: 'Which way?',
      }),
      line({
        minute: 5,
        kind: 'decision',
        actor: 'veni-forge',
        flow: 'F-7',
        summary: 'cursor',
        status: 'approve',
      }),
    ];

    expect(flowOf({ id: 'F-7', lines }).state).toBe('doing');
  });

  test('a later commit answers it too, when no decision was logged', () => {
    const lines = [
      line({
        minute: 0,
        kind: 'needs-owner',
        actor: 'pnt-ignis-1',
        flow: 'F-7',
        summary: 'Which way?',
      }),
      line({
        minute: 5,
        kind: 'commit',
        actor: 'pnt-ignis-1',
        flow: 'F-7',
        summary: 'went with cursor',
        ref: 'a1',
      }),
    ];

    expect(flowOf({ id: 'F-7', lines }).state).toBe('doing');
  });

  test('a message does not answer an ask', () => {
    const lines = [
      line({
        minute: 0,
        kind: 'needs-owner',
        actor: 'pnt-ignis-1',
        flow: 'F-7',
        summary: 'Which way?',
      }),
      line({
        minute: 5,
        kind: 'msg-sent',
        actor: 'pnt-ignis-1',
        flow: 'F-7',
        summary: 'reminder',
        ref: 'to:veni-forge',
      }),
    ];

    expect(flowOf({ id: 'F-7', lines }).state).toBe('ask');
  });

  test('a parked or rejected decision is Parked', () => {
    expect(flowOf({ id: 'F-5', lines: sampleLines() })).toMatchObject({
      state: 'waiting',
      closed: true,
    });

    const rejected = [
      line({ minute: 0, kind: 'commit', actor: 'a-1', flow: 'F-8', summary: 'spike', ref: 'x' }),
      line({
        minute: 5,
        kind: 'decision',
        actor: 'veni-forge',
        flow: 'F-8',
        summary: 'no',
        status: 'reject',
      }),
    ];

    expect(flowOf({ id: 'F-8', lines: rejected })).toMatchObject({
      state: 'dropped',
      closed: true,
    });
  });

  test('a park decision followed by a commit is Running again; a park alone stays Parked', () => {
    const parked = [
      line({ minute: 0, kind: 'commit', actor: 'a-1', flow: 'F-8', summary: 'spike', ref: 'x' }),
      line({
        minute: 5,
        kind: 'decision',
        actor: 'veni-forge',
        flow: 'F-8',
        summary: 'later',
        status: 'park',
      }),
    ];

    expect(flowOf({ id: 'F-8', lines: parked })).toMatchObject({ state: 'waiting', closed: true });

    const resumed = [
      ...parked,
      line({
        minute: 9,
        kind: 'commit',
        actor: 'a-1',
        flow: 'F-8',
        summary: 'picked it up again',
        ref: 'y',
      }),
    ];

    expect(flowOf({ id: 'F-8', lines: resumed }).state).toBe('doing');
    // A message after the park is not work: the flow stays parked.
    expect(
      flowOf({
        id: 'F-8',
        lines: [
          ...parked,
          line({
            minute: 9,
            kind: 'msg-sent',
            actor: 'a-1',
            flow: 'F-8',
            summary: 'note',
            ref: 'to:veni-forge',
          }),
        ],
      }),
    ).toMatchObject({ state: 'waiting', closed: true });
  });

  test('a merge is Done whatever follows it that is not work; a commit or a new pull request after it reopens', () => {
    const merged = [
      line({ minute: 0, kind: 'commit', actor: 'a-1', flow: 'F-8', summary: 'work', ref: 'x' }),
      line({
        minute: 5,
        kind: 'pr',
        actor: 'a-1',
        flow: 'F-8',
        summary: 'merged it',
        ref: 'merged:80',
      }),
    ];
    const chatter = [
      ...merged,
      line({
        minute: 9,
        kind: 'msg-sent',
        actor: 'a-1',
        flow: 'F-8',
        summary: 'thanks',
        ref: 'to:veni-forge',
      }),
      line({
        minute: 10,
        kind: 'needs-owner',
        actor: 'a-1',
        flow: 'F-9',
        summary: 'unrelated flow',
      }),
    ];

    expect(flowOf({ id: 'F-8', lines: merged }).state).toBe('done');
    expect(flowOf({ id: 'F-8', lines: chatter }).state).toBe('done');
    expect(
      flowOf({
        id: 'F-8',
        lines: [
          ...merged,
          line({
            minute: 12,
            kind: 'commit',
            actor: 'a-1',
            flow: 'F-8',
            summary: 'one more fix',
            ref: 'z',
          }),
        ],
      }).state,
    ).toBe('doing');
    expect(
      flowOf({
        id: 'F-8',
        lines: [
          ...merged,
          line({
            minute: 12,
            kind: 'pr',
            actor: 'a-1',
            flow: 'F-8',
            summary: 'a second PR',
            ref: '#81',
          }),
        ],
      }).state,
    ).toBe('doing');
  });

  test('an ask and its decision written in the same moment are ordered as they were logged', () => {
    const ask = line({
      minute: 3,
      kind: 'needs-owner',
      actor: 'a-1',
      flow: 'F-7',
      summary: 'Which way?',
    });
    const answer = {
      ...line({
        minute: 3,
        kind: 'decision',
        actor: 'veni-forge',
        flow: 'F-7',
        summary: 'cursor',
        status: 'approve',
      }),
      ts: ask.ts,
    };

    expect(flowOf({ id: 'F-7', lines: [ask, answer] }).state).toBe('doing');
    // The other way round, the ask is the later line and is still waiting.
    expect(flowOf({ id: 'F-7', lines: [answer, ask] }).state).toBe('ask');
  });

  test('a merged pull request is Done', () => {
    expect(flowOf({ id: 'F-4', lines: sampleLines() })).toMatchObject({ state: 'done' });
  });

  test('a failed CI run with nothing committed since is Blocked; a commit after it is Running again', () => {
    const failed = BoardGithub.eventsOf({
      pr: { ...PR_JSON, reviews: [], statusCheckRollup: [PR_JSON.statusCheckRollup[0]] },
      repo: 'VENIZIA-AI/vulcan',
    });

    expect(flowOf({ id: 'F-9', extra: failed })).toMatchObject({
      state: 'waiting',
      closed: false,
      holder: 'pnt-vulcan-1',
    });

    const fixed = fold({
      lines: [
        line({
          minute: 600,
          kind: 'commit',
          actor: 'pnt-vulcan-1',
          flow: 'F-9',
          summary: 'fix the lint',
          ref: 'f1',
        }),
      ],
      extra: failed,
    }).flows.find((flow) => {
      return flow.id === 'F-9';
    });

    expect(fixed?.state).toBe('doing');
  });

  test('changes requested with nothing committed since is Blocked', () => {
    const events = BoardGithub.eventsOf({
      pr: { ...PR_JSON, statusCheckRollup: [], reviews: [PR_JSON.reviews[0]] },
      repo: 'VENIZIA-AI/vulcan',
    });

    expect(flowOf({ id: 'F-9', extra: events })).toMatchObject({
      state: 'waiting',
      closed: false,
    });
  });

  test('an old failed run that a later approval and merge followed is not Blocked', () => {
    const events = BoardGithub.eventsOf({
      pr: { ...PR_JSON, state: 'MERGED', mergedAt: '2026-11-03T11:00:00Z' },
      repo: 'VENIZIA-AI/vulcan',
    });

    expect(flowOf({ id: 'F-9', extra: events })).toMatchObject({ state: 'done' });
  });
});

describe('FlowFold.fold: holder, attempts', () => {
  test('a login of the code host does not take a flow from the agent that works on it', () => {
    const merged = BoardGithub.eventsOf({
      pr: {
        ...PR_JSON,
        author: { login: 'octocat' },
        body: 'Flow: F-3',
        mergedAt: '2026-11-03T12:00:00Z',
      },
      repo: 'a/b',
    });
    const title = line({ minute: 1, kind: 'flow', actor: 'ardor', summary: 'A fix', flow: 'F-3' });
    const commit = line({
      minute: 2,
      kind: 'commit',
      actor: 'ardor',
      summary: 'commit',
      flow: 'F-3',
    });

    expect(flowOf({ id: 'F-3', lines: [title, commit], extra: merged }).holder).toBe('ardor');
    expect(flowOf({ id: 'F-3', lines: [title], extra: merged }).holder).toBe('ardor');
    expect(flowOf({ id: 'F-3', lines: [], extra: merged }).holder).toBe('octocat');
  });

  test('a flow that asks is held by the owner, whoever wrote its lines', () => {
    const merged = BoardGithub.eventsOf({
      pr: {
        ...PR_JSON,
        author: { login: 'octocat' },
        body: 'Flow: F-3',
        state: 'OPEN',
        mergedAt: null,
      },
      repo: 'a/b',
    });
    const title = line({ minute: 1, kind: 'flow', actor: 'ardor', summary: 'A fix', flow: 'F-3' });
    const ask = line({
      minute: 900,
      kind: 'needs-owner',
      actor: 'ardor',
      summary: 'Which way?',
      flow: 'F-3',
    });

    expect(flowOf({ id: 'F-3', lines: [title, ask] }).holder).toBe(OWNER);
    expect(flowOf({ id: 'F-3', lines: [title, ask], extra: merged })).toMatchObject({
      state: 'ask',
      holder: OWNER,
    });
  });

  test('the holder is the actor of the last work line; a named recipient later than the work takes it; an address does not', () => {
    expect(flowOf({ id: 'F-1', lines: sampleLines() }).holder).toBe('veni-forge');

    const quiet = [
      line({
        minute: 0,
        kind: 'commit',
        actor: 'pnt-vulcan-1',
        flow: 'F-6',
        summary: 'work',
        ref: 'a',
      }),
      line({
        minute: 3,
        kind: 'msg-sent',
        actor: 'pnt-vulcan-1',
        flow: 'F-6',
        summary: 'handing over',
        ref: 'to:uds:3326301.sock',
      }),
    ];

    expect(flowOf({ id: 'F-6', lines: quiet }).holder).toBe('pnt-vulcan-1');
  });

  test('CI runs of one check count as attempts 1, 2, 3; review rounds are counted', () => {
    const rerun = (conclusion: string, minute: number) => {
      return {
        name: 'Build, test and lint',
        status: 'COMPLETED',
        conclusion,
        completedAt: `2026-11-03T09:${String(minute).padStart(2, '0')}:00Z`,
      };
    };

    const events = BoardGithub.eventsOf({
      pr: {
        ...PR_JSON,
        statusCheckRollup: [rerun('FAILURE', 10), rerun('FAILURE', 20), rerun('SUCCESS', 30)],
      },
      repo: 'VENIZIA-AI/vulcan',
    });
    const flow = flowOf({ id: 'F-9', extra: events });

    expect(
      flow.events
        .filter((event) => {
          return event.action === 'ci';
        })
        .map((event) => {
          return event.attempt;
        }),
    ).toEqual([1, 2, 3]);
    expect(flow).toMatchObject({ ciRuns: 3, reviewRounds: 2 });
  });
});

describe('FlowFold.fold: the whole sample', () => {
  test('five flows and Unsorted, each with a state', () => {
    const { flows, decisions } = fold({ lines: sampleLines() });

    expect(
      Object.fromEntries(
        flows.map((flow) => {
          return [flow.id, flow.state];
        }),
      ),
    ).toEqual({
      'F-1': 'doing',
      'F-2': 'ask',
      'F-3': 'doing',
      'F-4': 'done',
      'F-5': 'waiting',
      Unsorted: 'doing',
    });
    expect(
      flows.find((flow) => {
        return flow.id === 'Unsorted';
      })?.title,
    ).toBe('Unsorted');
    expect(decisions['F-3']).toMatchObject({ choice: 'approve' });
    expect(decisions['F-5']).toMatchObject({ choice: 'later' });
  });

  test('lines of one flow are in time order whatever order they were read in', () => {
    const flow = flowOf({ id: 'F-3', lines: sampleLines().reverse() });

    expect(
      flow.events.map((event) => {
        return event.action;
      }),
    ).toEqual(['note', 'decision', 'commit']);
  });
});

describe('a commit line', () => {
  const summaryOf = (opts: { summary: string; ref?: string }) => {
    return flowOf({
      id: 'F-3',
      lines: [line({ minute: 1, kind: 'commit', actor: 'ignis', flow: 'F-3', ...opts })],
    }).events[0]?.summary;
  };

  const ref = '567f875755021676118986cd3c958b2f69fea888';

  test('says its short sha, then the subject the hook logged', () => {
    expect(summaryOf({ summary: 'fix the parser', ref })).toBe('567f875 fix the parser');
  });

  test('a line from before the subject was logged says the short sha alone, and one with no sha is left as it is', () => {
    expect(summaryOf({ summary: 'commit', ref })).toBe('567f875');
    expect(summaryOf({ summary: 'commit' })).toBe('commit');
  });
});

describe('BoardGithub.eventsOf', () => {
  const events = BoardGithub.eventsOf({ pr: PR_JSON, repo: 'VENIZIA-AI/vulcan' });

  test('the flow comes from Flow: F-n in the body, else from the branch, else Unsorted', () => {
    expect(
      new Set(
        events.map((event) => {
          return event.flowId;
        }),
      ),
    ).toEqual(new Set(['F-9']));
    expect(BoardGithub.flowOf({ body: '', branch: 'fix/F-12-thing' })).toBe('F-12');
    expect(BoardGithub.flowOf({ body: 'Flow: F-3', branch: 'fix/F-12-thing' })).toBe('F-3');
    expect(
      BoardGithub.eventsOf({ pr: { ...PR_JSON, body: '', headRefName: 'main' }, repo: 'a/b' })[0]
        .flowId,
    ).toBe('Unsorted');
  });

  test('a pull request that names no flow is on the flow that logged the commit its branch points to', () => {
    const head = '567f875755021676118986cd3c958b2f69fea888';
    const host = BoardGithub.eventsOf({
      pr: { ...PR_JSON, body: '', headRefName: 'fix/unknown-operator', headRefOid: head },
      repo: 'a/b',
    });

    const shownWith = (ref: string) => {
      return StatedLines.shown({
        events: [
          line({ minute: 1, kind: 'commit', actor: 'ignis', summary: 'commit', flow: 'F-3', ref }),
        ],
        since: 0,
        owner: OWNER,
        host,
      }).flows.find((flow) => {
        return flow.events.some((event) => {
          return event.action === 'pr';
        });
      })?.id;
    };

    expect(shownWith(head)).toBe('F-3');
    expect(shownWith('0'.repeat(40))).toBe('Unsorted');
  });

  test('opened, each finished check, each review; a check still running is left out', () => {
    expect(
      events.map((event) => {
        return `${event.action}:${event.status ?? ''}`;
      }),
    ).toEqual(['pr:open', 'ci:fail', 'ci:pass', 'review:fail', 'review:pass']);
    expect(events[0]).toMatchObject({
      summary: '#70 vulcan board show',
      actor: 'pnt-vulcan-1',
      link: 'https://github.com/VENIZIA-AI/vulcan/pull/70',
      ref: { repo: 'VENIZIA-AI/vulcan', pr: 70 },
    });
    expect(events[1]).toMatchObject({
      actor: 'CI',
      check: 'Build, test and lint',
      link: 'https://github.com/VENIZIA-AI/vulcan/actions/runs/1',
    });
  });

  test('merged adds a merge line; closed without merge closes the pull request', () => {
    const merged = BoardGithub.eventsOf({
      pr: { ...PR_JSON, state: 'MERGED', mergedAt: '2026-11-03T12:00:00Z' },
      repo: 'a/b',
    });
    const closed = BoardGithub.eventsOf({
      pr: { ...PR_JSON, state: 'CLOSED', closedAt: '2026-11-03T12:00:00Z' },
      repo: 'a/b',
    });

    expect(merged.at(-1)).toMatchObject({ action: 'merge', status: 'done' });
    expect(closed.at(-1)).toMatchObject({ action: 'pr', status: 'closed' });
  });

  test('a CI line after its pull request was closed does not decide the state', () => {
    const closed = BoardGithub.eventsOf({
      pr: {
        ...PR_JSON,
        state: 'CLOSED',
        closedAt: '2026-11-03T09:05:00Z',
        reviews: [],
        statusCheckRollup: [PR_JSON.statusCheckRollup[0]],
      },
      repo: 'a/b',
    });

    expect(flowOf({ id: 'F-9', extra: closed }).state).not.toBe('waiting');
  });

  test('anything that is not a pull request is ignored', () => {
    expect(BoardGithub.eventsOf({ pr: null, repo: 'a/b' })).toEqual([]);
    expect(BoardGithub.eventsOf({ pr: { title: 'x' }, repo: 'a/b' })).toEqual([]);
  });
});

describe('FlowFold.fold: the title of a flow', () => {
  const flowLine = (opts: { minute: number; title: string; why?: string; flow?: string }) => {
    return line({
      minute: opts.minute,
      kind: 'flow',
      actor: 'pnt-vulcan-1',
      flow: opts.flow ?? 'F-1',
      summary: opts.title,
      ...(opts.why === undefined ? {} : { why: opts.why }),
    });
  };

  test('a flow line names the flow and says why; the heading is no longer a message label', () => {
    const lines = [
      line({
        minute: 1,
        kind: 'msg-sent',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'status',
        ref: 'to:veni-forge',
      }),
      flowLine({
        minute: 2,
        title: 'Bảng theo dõi việc cho anh',
        why: 'để anh thấy việc nào chờ anh',
      }),
    ];
    const flow = flowOf({ id: 'F-1', lines });

    expect(flow).toMatchObject({
      title: 'Bảng theo dõi việc cho anh',
      named: true,
      why: 'để anh thấy việc nào chờ anh',
    });
  });

  test('the newest flow line gives the title; a newer one with no reason keeps the newest reason stated', () => {
    const lines = [
      flowLine({ minute: 1, title: 'First name', why: 'first reason' }),
      flowLine({ minute: 2, title: 'Second name', why: 'second reason' }),
    ];

    expect(flowOf({ id: 'F-1', lines })).toMatchObject({
      title: 'Second name',
      why: 'second reason',
    });
    expect(
      flowOf({ id: 'F-1', lines: [...lines, flowLine({ minute: 3, title: 'Third name' })] }),
    ).toEqual(expect.objectContaining({ title: 'Third name', named: true }));
    expect(
      flowOf({ id: 'F-1', lines: [...lines, flowLine({ minute: 3, title: 'Third name' })] }).why,
    ).toBe('second reason');
  });

  test("a flow with no flow line keeps today's heading and says it has no name", () => {
    const flow = flowOf({
      id: 'F-1',
      lines: [
        line({
          minute: 1,
          kind: 'commit',
          actor: 'pnt-vulcan-1',
          flow: 'F-1',
          summary: 'the lock',
          ref: 'abc1234',
        }),
      ],
    });

    expect(flow).toMatchObject({ title: 'the lock', named: false });
    expect(flow.why).toBeUndefined();
  });

  test('a flow made only of a flow line is a flow being done held by whoever wrote it', () => {
    expect(
      flowOf({ id: 'F-1', lines: [flowLine({ minute: 1, title: 'Name', why: 'why' })] }),
    ).toMatchObject({
      state: 'doing',
      holder: 'pnt-vulcan-1',
      title: 'Name',
    });
  });

  test('a flow line neither answers an ask nor reopens a merged flow', () => {
    const asked = [
      line({
        minute: 1,
        kind: 'needs-owner',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'Which way?',
      }),
      flowLine({ minute: 2, title: 'Name' }),
    ];
    const merged = [
      line({
        minute: 1,
        kind: 'pr',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'merged',
        ref: 'merged:5',
      }),
      flowLine({ minute: 2, title: 'Name' }),
    ];

    expect(flowOf({ id: 'F-1', lines: asked }).state).toBe('ask');
    expect(flowOf({ id: 'F-1', lines: merged }).state).toBe('done');
  });
});

describe('FlowFold.fold: agent plumbing', () => {
  const work = line({
    minute: 1,
    kind: 'commit',
    actor: 'pnt-vulcan-1',
    flow: 'F-1',
    summary: 'the lock',
    ref: 'abc1234',
  });

  test('session lines, subagent stops and the harness waiting are marked plumbing and kept in the flow', () => {
    const lines = [
      work,
      line({
        minute: 2,
        kind: 'session-stop',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'turn ended',
      }),
      line({
        minute: 3,
        kind: 'subagent-stop',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'Explore a1',
      }),
      line({
        minute: 4,
        kind: 'needs-owner',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'idle_prompt',
      }),
      line({
        minute: 5,
        kind: 'needs-owner',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'permission_prompt',
      }),
    ];
    const flow = flowOf({ id: 'F-1', lines });

    expect(
      flow.events.filter((event) => {
        return event.plumbing === true;
      }),
    ).toHaveLength(4);
    expect(
      flow.events.filter((event) => {
        return event.plumbing !== true;
      }),
    ).toHaveLength(1);
    expect(
      flow.events.filter((event) => {
        return event.needsOwner === true;
      }),
    ).toEqual([]);
  });

  test('the harness waiting never makes a flow wait on the owner, and a person asking still does', () => {
    const idle = line({
      minute: 2,
      kind: 'needs-owner',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'idle_prompt',
    });
    const asked = line({
      minute: 3,
      kind: 'needs-owner',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'Which way?',
    });

    expect(flowOf({ id: 'F-1', lines: [work, idle] }).state).toBe('doing');
    expect(flowOf({ id: 'F-1', lines: [work, idle] }).askId).toBeUndefined();
    expect(flowOf({ id: 'F-1', lines: [work, idle, asked] })).toMatchObject({
      state: 'ask',
      holder: OWNER,
    });
    expect(
      flowOf({ id: 'F-1', lines: [work, idle, asked] }).events.find((event) => {
        return event.summary === 'Which way?';
      }),
    ).not.toHaveProperty('plumbing');
  });

  test('plumbing moves no state, no last line, no title and does not undo a merge', () => {
    const merged = line({
      minute: 2,
      kind: 'pr',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'merged',
      ref: 'merged:5',
    });
    const plain = flowOf({ id: 'F-1', lines: [work, merged] });
    const noisy = flowOf({
      id: 'F-1',
      lines: [
        work,
        merged,
        line({
          minute: 3,
          kind: 'session-start',
          actor: 'pnt-vulcan-1',
          flow: 'F-1',
          summary: 'resume',
        }),
        line({
          minute: 4,
          kind: 'needs-owner',
          actor: 'pnt-vulcan-1',
          flow: 'F-1',
          summary: 'idle_prompt',
        }),
      ],
    });

    expect({ ...noisy, events: [] }).toEqual({ ...plain, events: [] });
    expect(noisy.state).toBe('done');
  });

  test('a flow with plumbing only is running, with its lines kept for the page to show on request', () => {
    const flow = flowOf({
      id: 'Unsorted',
      lines: [
        line({ minute: 1, kind: 'session-start', actor: 'pnt-ignis-1', summary: 'startup' }),
        line({ minute: 2, kind: 'session-stop', actor: 'pnt-ignis-1', summary: 'turn ended' }),
      ],
    });

    expect(flow).toMatchObject({
      state: 'doing',
      named: false,
      title: 'Unsorted',
      holder: 'pnt-ignis-1',
    });
    expect(
      flow.events.every((event) => {
        return event.plumbing === true;
      }),
    ).toBe(true);
    expect(flow.events).toHaveLength(2);
    expect(
      flow.events.find((event) => {
        return event.id === flow.lastId;
      }),
    ).toBeDefined();
  });

  test('a harness prompt is not what an agent is doing', () => {
    const { agents } = fold({
      lines: [
        work,
        line({
          minute: 2,
          kind: 'needs-owner',
          actor: 'pnt-vulcan-1',
          flow: 'F-1',
          summary: 'idle_prompt',
        }),
      ],
    });

    expect(agents['pnt-vulcan-1'].current).toBe('the lock');
  });
});

describe('FlowFold.fold: the context and the next step of a flow', () => {
  const flowLine = (opts: { minute: number; title: string; context?: string; next?: string }) => {
    return line({
      minute: opts.minute,
      kind: 'flow',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: opts.title,
      ...(opts.context === undefined ? {} : { context: opts.context }),
      ...(opts.next === undefined ? {} : { next: opts.next }),
    });
  };

  test('the newest flow line gives title and context; a newer line that leaves out the context drops it, and one that leaves out the next step keeps it', () => {
    const first = flowLine({ minute: 1, title: 'A', context: 'old context', next: 'old next' });
    const second = flowLine({ minute: 2, title: 'B', context: 'new context', next: 'new next' });
    const third = flowLine({ minute: 3, title: 'C', next: 'only next' });

    expect(flowOf({ id: 'F-1', lines: [first, second] })).toMatchObject({
      title: 'B',
      context: 'new context',
      next: 'new next',
    });
    expect(flowOf({ id: 'F-1', lines: [first, second, third] })).toMatchObject({
      title: 'C',
      next: 'only next',
    });
    expect(flowOf({ id: 'F-1', lines: [first, second, third] }).context).toBeUndefined();

    const fourth = flowLine({ minute: 4, title: 'D', context: 'last context' });

    expect(flowOf({ id: 'F-1', lines: [first, second, third, fourth] })).toMatchObject({
      title: 'D',
      context: 'last context',
      next: 'only next',
    });
  });

  test('a flow with work and one with only a flow line both carry them; the flow line stays one line of the flow', () => {
    const work = line({
      minute: 2,
      kind: 'commit',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'the lock',
      ref: 'abc1234',
    });
    const named = flowLine({ minute: 1, title: 'A', context: 'what it is', next: 'who does what' });
    const only = flowOf({ id: 'F-1', lines: [named] });
    const mixed = flowOf({ id: 'F-1', lines: [named, work] });

    expect(only).toMatchObject({ context: 'what it is', next: 'who does what', state: 'doing' });
    expect(mixed).toMatchObject({ context: 'what it is', next: 'who does what' });
    expect(
      mixed.events.find((event) => {
        return event.action === 'flow';
      }),
    ).toMatchObject({
      isTitle: true,
      context: 'what it is',
      next: 'who does what',
    });
  });
});

describe('FlowFold.fromLog: a session with no name of its own', () => {
  test('creates no agent, for a line of any kind; its lines stay in their flows', () => {
    const log = FlowFold.fromLog({
      events: [
        line({ minute: 1, kind: 'session-start', actor: 'claude:abcdef12', summary: 'resume' }),
        line({ minute: 2, kind: 'session-start', actor: 'unknown', summary: 'startup' }),
        line({ minute: 3, kind: 'session-start', actor: 'pnt-vulcan-1', summary: 'startup' }),
        line({
          minute: 4,
          kind: 'commit',
          actor: 'claude:abcdef12',
          flow: 'F-1',
          summary: 'the lock',
          ref: 'abc1234',
        }),
      ],
    });

    expect(Object.keys(log.agents)).toEqual(['pnt-vulcan-1']);
    expect(
      log.events.filter((event) => {
        return event.actor === 'claude:abcdef12';
      }),
    ).toHaveLength(2);
  });
});

describe('FlowFold.fromLog: the direction of a message', () => {
  test('a message got keeps its direction and its sender; one sent has a recipient', () => {
    const log = FlowFold.fromLog({
      events: [
        line({
          minute: 1,
          kind: 'msg-received',
          actor: 'a',
          flow: 'F-1',
          summary: 'r',
          ref: 'from:b',
        }),
        line({ minute: 2, kind: 'msg-sent', actor: 'a', flow: 'F-1', summary: 's', ref: 'to:c' }),
        line({ minute: 3, kind: 'msg-received', actor: 'a', flow: 'F-1', summary: 'x' }),
      ],
    });

    expect(log.events[0]).toMatchObject({ action: 'msg', incoming: true, from: 'b' });
    expect(log.events[0].to).toBeUndefined();
    expect(log.events[1]).toMatchObject({ action: 'msg', to: 'c' });
    expect(log.events[1].incoming).toBeUndefined();
    expect(log.events[2]).toMatchObject({ incoming: true });
    expect(log.events[2].from).toBeUndefined();
  });

  test('a received line never carries a recipient, even when its ref names one', () => {
    const log = FlowFold.fromLog({
      events: [
        line({
          minute: 1,
          kind: 'msg-received',
          actor: 'a',
          flow: 'F-1',
          summary: 'r',
          ref: 'to:c',
        }),
      ],
    });

    expect(log.events[0]).toMatchObject({ action: 'msg', incoming: true });
    expect(log.events[0].to).toBeUndefined();
    expect(log.events[0].from).toBeUndefined();
  });
});

describe('FlowFold.fold: a flow line only names the flow', () => {
  const flowLine = (minute: number, title: string) => {
    return line({
      minute,
      kind: 'flow',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: title,
      why: 'because',
    });
  };

  test('renaming a merged flow leaves its state, holder and last line as they were', () => {
    const lines = [
      line({
        minute: 1,
        kind: 'commit',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'the lock',
        ref: 'abc1234',
      }),
      line({
        minute: 2,
        kind: 'pr',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'merged',
        ref: 'merged:5',
      }),
    ];
    const before = flowOf({ id: 'F-1', lines });
    const after = flowOf({ id: 'F-1', lines: [...lines, flowLine(3, 'Renamed')] });

    expect(after).toMatchObject({
      title: 'Renamed',
      named: true,
      why: 'because',
      state: 'done',
    });
    expect({ ...after, title: '', named: false, why: undefined, events: [] }).toEqual({
      ...before,
      title: '',
      named: false,
      why: undefined,
      events: [],
    });
    expect(
      after.events.find((event) => {
        return event.id === after.lastId;
      })?.action,
    ).toBe('merge');
    expect(
      after.events.filter((event) => {
        return event.action === 'flow';
      }),
    ).toHaveLength(1);
  });

  test('a title written first or between lines changes no state and no last line either', () => {
    const work = [
      line({
        minute: 2,
        kind: 'commit',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'the lock',
        ref: 'abc1234',
      }),
      line({
        minute: 4,
        kind: 'pr',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary: 'the pr',
        ref: '#9',
      }),
    ];
    const plain = flowOf({ id: 'F-1', lines: work });
    const named = flowOf({
      id: 'F-1',
      lines: [flowLine(1, 'Early'), flowLine(3, 'Middle'), ...work],
    });

    expect(named).toMatchObject({
      title: 'Middle',
      lastId: plain.lastId,
      state: plain.state,
    });
  });
});

describe('FlowFold.fold: a harness ask with a title', () => {
  const work = line({
    minute: 1,
    kind: 'commit',
    actor: 'pnt-vulcan-1',
    flow: 'F-1',
    summary: 'the lock',
    ref: 'abc1234',
  });

  test('the notification type from the hook makes it plumbing whatever its title says', () => {
    const asked = line({
      minute: 2,
      kind: 'needs-owner',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'Claude needs your permission to use Bash',
      notification: 'permission_prompt',
      source: 'claude-hook',
    });
    const flow = flowOf({ id: 'F-1', lines: [work, asked] });

    expect(flow.state).toBe('doing');
    expect(flow.askId).toBeUndefined();
    expect(
      flow.events.find((event) => {
        return event.summary.startsWith('Claude needs');
      }),
    ).toMatchObject({
      plumbing: true,
    });
    expect(fold({ lines: [work, asked] }).agents['pnt-vulcan-1'].current).toBe('the lock');
  });

  test('a line written before the field existed is judged by its summary, in any case and with spaces', () => {
    for (const summary of ['idle_prompt', ' Permission_Prompt ', 'ELICITATION_DIALOG']) {
      const old = line({
        minute: 2,
        kind: 'needs-owner',
        actor: 'pnt-vulcan-1',
        flow: 'F-1',
        summary,
        source: 'claude-hook',
      });

      expect(flowOf({ id: 'F-1', lines: [work, old] }).state, summary).toBe('doing');
    }
  });

  test('a question someone wrote still makes the flow wait, with or without a title-like text', () => {
    const asked = line({
      minute: 2,
      kind: 'needs-owner',
      actor: 'pnt-vulcan-1',
      flow: 'F-1',
      summary: 'Claude needs your decision on the schema',
    });

    expect(flowOf({ id: 'F-1', lines: [work, asked] })).toMatchObject({
      state: 'ask',
      holder: OWNER,
    });
  });
});

describe('FlowFold.fromLog: a tool tick', () => {
  test('makes the agent working at the time of the tick, and is not an event of any flow', () => {
    const log = FlowFold.fromLog({
      events: [
        line({ minute: 1, kind: 'session-start', actor: 'a', summary: 'startup' }),
        line({ minute: 2, kind: 'session-stop', actor: 'a', summary: 'turn ended' }),
        line({ minute: 9, kind: 'tool-tick', actor: 'a', summary: 'using a tool' }),
      ],
    });

    expect(log.agents.a).toMatchObject({ state: 'working', current: '' });
    expect(log.agents.a.checkedAt).toBe(
      line({ minute: 9, kind: 'tool-tick', actor: 'a', summary: 'x' }).ts,
    );
    expect(
      log.events.filter((event) => {
        return event.action === 'tool-tick';
      }),
    ).toEqual([]);
    expect(
      log.events.map((event) => {
        return event.plumbing;
      }),
    ).toEqual([true, true]);
  });

  test('keeps what the agent was doing, and a later stop puts it back to idle', () => {
    const log = FlowFold.fromLog({
      events: [
        line({
          minute: 1,
          kind: 'commit',
          actor: 'a',
          flow: 'F-1',
          summary: 'the work',
          ref: 'abc1234',
        }),
        line({ minute: 2, kind: 'tool-tick', actor: 'a', summary: 'using a tool' }),
      ],
    });

    expect(log.agents.a.current).toBe('the work');
    expect(
      FlowFold.fromLog({
        events: [
          line({ minute: 1, kind: 'tool-tick', actor: 'a', summary: 't' }),
          line({ minute: 2, kind: 'session-stop', actor: 'a', summary: 'turn ended' }),
        ],
      }).agents.a.state,
    ).toBe('idle');
  });
});

describe('FlowFold.fold: the work order older flow lines give', () => {
  const flowLine = (opts: { minute: number; flow?: string; order?: number | null }) => {
    return line({
      minute: opts.minute,
      kind: 'flow',
      actor: 'pnt-vulcan-1',
      flow: opts.flow ?? 'F-1',
      summary: 'Sign in',
      ...(opts.order === undefined ? {} : { order: opts.order }),
    });
  };

  const numbers = (lines: ReturnType<typeof sampleLines>) => {
    return ['F-1', 'F-2'].map((id) => {
      return flowOf({ id, lines }).order;
    });
  };

  test('the newest flow line that has an order places the flow, and a retitle without one keeps it', () => {
    const other = flowLine({ minute: 1, flow: 'F-2', order: 3 });
    const first = flowLine({ minute: 2, order: 4 });
    const second = flowLine({ minute: 3, order: 2 });
    const retitle = flowLine({ minute: 4 });

    expect(numbers([other, first])).toEqual([2, 1]);
    expect(numbers([other, first, second])).toEqual([1, 2]);
    expect(numbers([other, first, second, retitle])).toEqual([1, 2]);
  });

  test('null clears it, and a later retitle stays cleared', () => {
    const set = flowLine({ minute: 1, order: 4 });
    const other = flowLine({ minute: 2, flow: 'F-2', order: 5 });
    const cleared = flowLine({ minute: 3, order: null });
    const retitle = flowLine({ minute: 4 });

    expect(numbers([set, other])).toEqual([1, 2]);
    expect(numbers([set, other, cleared])).toEqual([2, 1]);
    expect(numbers([set, other, cleared, retitle])).toEqual([2, 1]);
    expect(numbers([set, other, cleared, retitle, flowLine({ minute: 5, order: 3 })])).toEqual([
      1, 2,
    ]);
  });
});
