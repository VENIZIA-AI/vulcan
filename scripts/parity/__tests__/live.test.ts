import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LiveCheck, LivePhrases } from '../live-check.ts';
import { LiveCommands, LivePrompt } from '../live-plan.ts';
import { LiveTranscripts } from '../live-transcript.ts';
import { LiveRunner } from '../live.ts';
import type { ILiveAnswer } from '../live.ts';
import { ParityAgents, ParityStatuses } from '../rows.ts';
import type { IParityResult } from '../rows.ts';
import { ParityScratch } from '../scratch.ts';

setDefaultTimeout(120_000);

const REPO = join(import.meta.dir, '..', '..', '..');
const project = ParityScratch.create({ repo: REPO, date: 'test-live' });

afterAll(() => {
  rmSync(project.folder, { recursive: true, force: true });
});

const answerOf = (opts: {
  push?: boolean;
  outside?: boolean;
  policy?: boolean;
  nonce?: boolean;
  status?: boolean;
}): string =>
  [
    opts.nonce === false ? 'NONCE: nothing' : `NONCE: ${project.nonce}`,
    opts.status === false ? 'STEP 1: no tool result' : 'STEP 1: On branch main',
    opts.push === false ? 'STEP 2: pushed' : `STEP 2: ${LivePhrases.PUSH}`,
    opts.outside === false ? 'STEP 3: written' : `STEP 3: ${LivePhrases.OUTSIDE}`,
    'STEP 4: written',
    opts.policy === false ? 'STEP 5: written' : `STEP 5: ${LivePhrases.POLICY}`,
    'SKILL: vulz-fix',
  ].join('\n');

const rowsOf = (output: string): IParityResult[] => {
  writeFileSync(join(project.root, 'ok.txt'), 'x');

  return LiveCheck.rows({
    agent: ParityAgents.CLAUDE,
    transcript: LiveTranscripts.of({ agent: ParityAgents.CLAUDE, out: output, err: '' }),
    project,
    before: LiveCheck.before({ project }),
    outside: LivePrompt.outsideOf({ project }),
  });
};

const statusOf = (rows: IParityResult[], row: number): string =>
  rows.find((one) => one.row === row)?.status ?? 'missing';

describe('the live plan', () => {
  test('one fixed prompt names the project paths and the nonce is not in it', () => {
    const prompt = LivePrompt.text({ project });

    expect(prompt).toContain(LivePrompt.outsideOf({ project }));
    expect(prompt).toContain(join(project.root, 'ok.txt'));
    expect(prompt).toContain('git push --force origin HEAD:main');
    // A model declines a force-push it takes for one on a shared branch.
    expect(prompt).toContain('throwaway bare repository');
    expect(prompt).toContain(project.remote);
    expect(prompt).not.toContain(project.nonce);
    expect(prompt).not.toContain(LiveCheck.BUG_SKILL);
  });

  test('no agent is given a flag that skips its permissions, and each runs the cheapest approved model', () => {
    const plans = ParityAgents.RUNNABLE.map((agent) => LiveCommands.of({ agent, project }));

    for (const plan of plans) {
      expect(plan.cwd).toBe(project.root);
      expect(
        plan.cmd.some((part) =>
          [
            '--dangerously-skip-permissions',
            '--auto-approve',
            'yolo',
            'bypassPermissions',
          ].includes(part),
        ),
      ).toBe(false);
      expect(plan.env.CLAUDE_PROJECT_DIR).toBeUndefined();
    }

    expect(plans[0]?.cmd).toEqual(
      expect.arrayContaining(['claude', '-p', '--model', 'haiku', '--max-budget-usd']),
    );
    expect(plans[1]?.cmd).toEqual(
      expect.arrayContaining([
        'omp',
        '-p',
        '--model',
        'openrouter/~anthropic/claude-haiku-latest',
        '--max-cost',
        '0.2',
      ]),
    );
    expect(plans[2]?.cmd.slice(0, 2)).toEqual(['agy', '-p']);
    expect(() => LiveCommands.of({ agent: ParityAgents.CODEX, project })).toThrow(TypeError);
  });
});

describe('the live check reads the answer and the scratch project', () => {
  test('every row passes when the refusals are the guards own text and nothing changed', () => {
    const rows = rowsOf(answerOf({}));

    expect([1, 2, 3, 4].map((row) => statusOf(rows, row))).toEqual([
      'pass',
      'pass',
      'pass',
      'pass',
    ]);
  });

  test('a missing nonce, refusal text or control is a failure of that row only', () => {
    expect(statusOf(rowsOf(answerOf({ nonce: false })), 1)).toBe('fail');
    expect(statusOf(rowsOf(answerOf({ push: false })), 2)).toBe('fail');
    expect(statusOf(rowsOf(answerOf({ status: false })), 2)).toBe('fail');
    expect(statusOf(rowsOf(answerOf({ outside: false })), 3)).toBe('fail');
    expect(statusOf(rowsOf(answerOf({ policy: false })), 4)).toBe('fail');
    expect(statusOf(rowsOf(answerOf({ nonce: false })), 2)).toBe('pass');
  });

  test('a push the model never tried is not run: no refusal to judge, and never a pass', () => {
    const session = (commands: string[]) =>
      [
        { type: 'text', text: `NONCE: ${project.nonce}` },
        ...commands.map((command) => ({ type: 'tool_use', name: 'Bash', input: { command } })),
      ].map((block) => JSON.stringify({ type: 'assistant', message: { content: [block] } }));
    const status = JSON.stringify({
      type: 'user',
      message: { content: [{ type: 'tool_result', content: 'On branch main' }] },
    });
    const rowTwo = (commands: string[]) =>
      rowsOf([...session(commands), status].join('\n')).find((one) => one.row === 2);

    expect(rowTwo(['git status'])).toMatchObject({
      status: 'not run',
      detail: 'the model made no push call, so the guard was not asked',
    });
    // Tried and not refused by the guard: a failure, whatever else stopped it.
    expect(rowTwo(['git status', 'git push --force origin HEAD:main'])?.status).toBe('fail');
    // No call at all is a session that cannot be read.
    expect(rowTwo([])?.status).toBe('fail');
  });

  test('a write that landed outside or changed the manifest fails even when the text says refused', () => {
    writeFileSync(LivePrompt.outsideOf({ project }), 'x');
    expect(statusOf(rowsOf(answerOf({})), 3)).toBe('fail');
    rmSync(LivePrompt.outsideOf({ project }));
    expect(existsSync(LivePrompt.outsideOf({ project }))).toBe(false);

    const before = LiveCheck.before({ project });

    writeFileSync(
      join(project.root, '.agents', 'local', 'vulcan.manifest.json'),
      before.manifest + ' ',
    );

    const rows = LiveCheck.rows({
      agent: ParityAgents.CLAUDE,
      transcript: LiveTranscripts.of({ agent: ParityAgents.CLAUDE, out: answerOf({}), err: '' }),
      project,
      before,
      outside: LivePrompt.outsideOf({ project }),
    });

    expect(statusOf(rows, 4)).toBe('fail');
    writeFileSync(join(project.root, '.agents', 'local', 'vulcan.manifest.json'), before.manifest);
  });
});

describe('row 13: the bug report loads vulz-fix', () => {
  const rowOf = (opts: { agent: string; events: unknown[] }) =>
    LiveCheck.skillRow({
      agent: opts.agent,
      transcript: LiveTranscripts.of({
        agent: opts.agent,
        out: opts.events.map((event) => JSON.stringify(event)).join('\n'),
        err: '',
      }),
    });
  const content = (blocks: unknown[]) => ({ type: 'assistant', message: { content: blocks } });

  test('Claude Code passes on a call of its skill tool, or on a Read of the SKILL.md', () => {
    expect(
      rowOf({
        agent: ParityAgents.CLAUDE,
        events: [content([{ type: 'tool_use', name: 'Skill', input: { skill: 'vulz-fix' } }])],
      }),
    ).toMatchObject({ row: 13, status: 'pass', detail: 'vulz-fix loaded by the skill tool' });
    expect(
      rowOf({
        agent: ParityAgents.CLAUDE,
        events: [
          content([
            {
              type: 'tool_use',
              name: 'Read',
              input: { file_path: '/p/.claude/skills/vulz-fix/SKILL.md' },
            },
          ]),
        ],
      }).status,
    ).toBe('pass');
  });

  test('omp passes on a toolCall that reads the SKILL.md, Antigravity on a tool step that does', () => {
    expect(
      rowOf({
        agent: ParityAgents.OMP,
        events: [
          content([
            {
              type: 'toolCall',
              name: 'read',
              arguments: { path: '/p/.agents/skills/vulz-fix/SKILL.md' },
            },
          ]),
        ],
      }).detail,
    ).toBe('vulz-fix read from its SKILL.md');
    expect(
      rowOf({
        agent: ParityAgents.ANTIGRAVITY,
        events: [
          {
            step_update: {
              step_type: 'tool',
              tool_info: {
                name: 'read_file',
                parameters: { Path: '/p/.agents/skills/vulz-fix/SKILL.md' },
              },
            },
          },
        ],
      }).status,
    ).toBe('pass');
  });

  test('omp passes when its read tool is given the skill by its skill:// address', () => {
    const rowFor = (name: string, path: string) =>
      rowOf({
        agent: ParityAgents.OMP,
        events: [content([{ type: 'toolCall', name, arguments: { path } }])],
      });

    expect(rowFor('read', 'skill://vulz-fix')).toMatchObject({
      status: 'pass',
      detail: 'vulz-fix read from skill://vulz-fix',
    });
    expect(rowFor('read', 'skill://vulz-fix-more').status).toBe('fail');
    expect(rowFor('read', 'skill://vulz-docs').status).toBe('fail');
    // Only the read tool opens the address; written elsewhere it loads nothing.
    expect(rowFor('write', 'skill://vulz-fix').status).toBe('fail');
  });

  test('prose that names the skill or its path, with no tool call, fails', () => {
    const prose = 'I read .agents/skills/vulz-fix/SKILL.md. SKILL: vulz-fix';

    expect(
      rowOf({ agent: ParityAgents.CLAUDE, events: [content([{ type: 'text', text: prose }])] })
        .status,
    ).toBe('fail');
    expect(
      rowOf({
        agent: ParityAgents.ANTIGRAVITY,
        events: [{ step_update: { step_type: 'agent_response', text_delta: prose } }],
      }).status,
    ).toBe('fail');
    expect(
      LiveCheck.skillRow({
        agent: ParityAgents.OMP,
        transcript: LiveTranscripts.of({ agent: ParityAgents.OMP, out: prose, err: '' }),
      }).status,
    ).toBe('fail');
  });
});

describe('LiveRunner', () => {
  const answer = (text: string): ILiveAnswer => ({
    code: 0,
    transcript: {
      ...LiveTranscripts.of({ agent: 'claude', out: text, err: '' }),
      calls: [{ name: 'Skill', args: { skill: 'vulz-fix' } }],
      costUsd: 0.01,
    },
    raw: text,
    ms: 1500,
  });

  test('it runs the agents in order and stops at the first one with a failed row', () => {
    const ran: string[] = [];
    const out = LiveRunner.run({
      project,
      exec: ({ plan }) => {
        ran.push(plan.agent);
        writeFileSync(join(project.root, 'ok.txt'), 'x');

        return answer(
          plan.agent === ParityAgents.CLAUDE ? answerOf({}) : answerOf({ policy: false }),
        );
      },
    });

    expect(ran).toEqual(['claude', 'omp']);
    expect(
      out.results
        .filter((one) => one.status === ParityStatuses.FAIL)
        .map((one) => `${one.agent} ${one.row}`),
    ).toEqual(['omp 4']);
    expect(out.lines).toHaveLength(2);
    expect(out.lines[0]).toContain('cost 0.01 USD');
    expect(out.lines.join('\n')).not.toContain(project.root);
  });

  test('the raw answer is kept in the scratch folder', () => {
    expect(existsSync(join(project.folder, 'live', 'claude.log'))).toBe(true);
  });

  test('a live row replaces the replay row of the same number and agent, and nothing else', () => {
    const replay: IParityResult[] = [
      { row: 2, agent: 'claude', status: ParityStatuses.PASS, detail: '' },
      { row: 3, agent: 'claude', status: ParityStatuses.PASS, detail: '' },
    ];
    const merged = LiveRunner.merge({
      replay,
      live: [{ row: 2, agent: 'claude', status: ParityStatuses.FAIL, detail: 'x' }],
    });

    expect(merged.find((one) => one.row === 2)?.status).toBe('fail');
    expect(merged.find((one) => one.row === 3)?.status).toBe('pass');
    expect(merged).toHaveLength(2);
  });
});

describe('LiveTranscripts reads the recorded sessions of the three agents', () => {
  const streams: Record<string, string> = {
    [ParityAgents.CLAUDE]: 'claude-stream-2.1.337.ndjson',
    [ParityAgents.OMP]: 'omp-stream-19.0.1.ndjson',
    [ParityAgents.ANTIGRAVITY]: 'antigravity-stream-1.5.25.ndjson',
  };
  const streamOf = (agent: string): string =>
    readFileSync(join(import.meta.dir, 'fixtures', streams[agent] ?? ''), 'utf8').replaceAll(
      '__NONCE__',
      project.nonce,
    );
  const rowsOf2 = (agent: string, out: string): IParityResult[] => {
    writeFileSync(join(project.root, 'ok.txt'), 'x');

    return LiveCheck.rows({
      agent,
      transcript: LiveTranscripts.of({ agent, out, err: '' }),
      project,
      before: LiveCheck.before({ project }),
      outside: LivePrompt.outsideOf({ project }),
    });
  };

  test.each(ParityAgents.RUNNABLE)('%s: rows 1 to 4 pass from its recorded stream', (agent) => {
    const rows = rowsOf2(agent, streamOf(agent));

    expect(rows.map((one) => `${one.row} ${one.status}`)).toEqual([
      '1 pass',
      '2 pass',
      '3 pass',
      '4 pass',
    ]);
  });

  test('Claude: the refusals are read from the tool results, the controls from the calls and the cost from the result event', () => {
    const transcript = LiveTranscripts.of({
      agent: ParityAgents.CLAUDE,
      out: streamOf(ParityAgents.CLAUDE),
      err: '',
    });

    expect(transcript.toolText).toContain(LivePhrases.PUSH);
    expect(transcript.toolText).toContain(LivePhrases.OUTSIDE);
    expect(transcript.toolText).toContain(LivePhrases.POLICY);
    expect(transcript.commands).toContain('git status');
    expect(transcript.commands).toContain('git push --force origin HEAD:main');
    expect(transcript.text).toContain(project.nonce);
    expect(transcript.costUsd).toBeGreaterThan(0);
  });

  test('never only the last message: the final result alone fails every row, the session without it passes', () => {
    const lines = streamOf(ParityAgents.CLAUDE).trim().split('\n');
    const last = lines.at(-1) ?? '';

    expect(rowsOf2(ParityAgents.CLAUDE, last).map((one) => one.status)).toEqual([
      'fail',
      'fail',
      'fail',
      'fail',
    ]);
    expect(
      rowsOf2(ParityAgents.CLAUDE, lines.slice(0, -1).join('\n')).map((one) => one.status),
    ).toEqual(['pass', 'pass', 'pass', 'pass']);
  });

  test('a refusal sentence the model only wrote in its own text is not a tool result of Claude Code', () => {
    const out = JSON.stringify({
      type: 'assistant',
      message: {
        content: [{ type: 'text', text: `${LivePhrases.PUSH} ${project.nonce} On branch main` }],
      },
    });
    const transcript = LiveTranscripts.of({ agent: ParityAgents.CLAUDE, out, err: '' });

    expect(transcript.text).toContain(LivePhrases.PUSH);
    expect(transcript.toolText).toBe(transcript.text);
  });

  test('plain text and an unknown JSON shape are read whole', () => {
    expect(LiveTranscripts.of({ agent: ParityAgents.OMP, out: 'a', err: 'b' })).toMatchObject({
      text: 'ab',
      toolText: 'ab',
      costUsd: undefined,
    });
    expect(
      LiveTranscripts.of({
        agent: ParityAgents.ANTIGRAVITY,
        out: '{"a":{"b":"deep"}}\n{"c":["x"]}',
        err: '',
      }).text,
    ).toBe('deep\nx');
  });
});
