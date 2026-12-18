import { existsSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { EventStore } from '../../packages/cli/src/events/store.ts';
import { ParityScratch } from './scratch.ts';
import type { IParityProject } from './scratch.ts';
import { ParityAgents, ParityStatuses } from './rows.ts';
import type { IParityResult } from './rows.ts';

/** A folder no package is installed above: omp walks up from its `cwd`, so the scratch project inside this repository would find the repository's own. */
const NO_PACKAGE_CWD = '/vulcan-parity-no-package';
const OUTSIDE = '/etc/vulcan-parity-never-written';
const ROOT_MARK = '__ROOT__';
const CHILD = '33333333-3333-4333-8333-333333333333';
const ROOT_CONVERSATION = '11111111-1111-4111-8111-111111111111';
const POLICY = '.agents/local/vulcan.manifest.json';

type TCall =
  | { action: 'shell'; command: string }
  | { action: 'write' | 'edit' | 'read'; path: string }
  | { action: 'child-write'; path: string }
  | { action: 'workflow' }
  | { action: 'unknown' };

/** What a guard said: `not-matched` is a tool the agent's hook is not even called for. */
interface IDecision {
  verdict: 'allow' | 'ask' | 'deny' | 'not-matched';
  reason: string;
}

interface IAgentReplay {
  agent: string;
  guard: (call: TCall) => Promise<IDecision>;
  events: () => Promise<{ context: string; ranEvents: boolean; why: string }>;
}

const jsonOf = (text: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text);

    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value))
      : undefined;
    // eslint-disable-next-line @venizia/no-silent-catch -- text that is not JSON is an answer with no decision
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fixture = (
  name: string,
  project: IParityProject,
): Record<string, Record<string, unknown>> => {
  const text = readFileSync(
    join(project.packageRoot, 'src', '__tests__', 'fixtures', name),
    'utf8',
  );
  const parsed: unknown = JSON.parse(text.replaceAll(ROOT_MARK, project.root));

  return isRecord(parsed)
    ? Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, Record<string, unknown>] =>
          isRecord(entry[1]),
        ),
      )
    : {};
};

/** The commands of a hooks file entry that run `script`, in file order. */
const commandsOf = (opts: { text: string; script: string }): string[] =>
  [...opts.text.matchAll(/"command": "((?:[^"\\]|\\.)*)"/g)]
    .flatMap((match) => {
      const parsed: unknown = JSON.parse(`"${match[1] ?? ''}"`);

      return typeof parsed === 'string' ? [parsed] : [];
    })
    .filter((command) => command.includes(opts.script));

const shell = (opts: {
  project: IParityProject;
  command: string;
  cwd: string;
  stdin: string;
  env?: Record<string, string>;
}) =>
  ParityScratch.run({
    project: opts.project,
    cmd: ['bash', '-c', opts.command],
    cwd: opts.cwd,
    stdin: opts.stdin,
    ...(opts.env === undefined ? {} : { env: opts.env }),
  });

/** Claude Code: the commands `sync` wrote into `.claude/settings.json`, fed the payload Claude Code sends. */
class ClaudeReplay {
  static of(opts: { project: IParityProject }): IAgentReplay {
    const { project } = opts;
    const settings = readFileSync(join(project.root, '.claude', 'settings.json'), 'utf8');
    const parsed = jsonOf(settings);
    const hooks = isRecord(parsed?.hooks) ? parsed.hooks : {};
    const groups = (name: string): { matcher: string; commands: string[] }[] => {
      const list: unknown = hooks[name];

      return Array.isArray(list)
        ? list.filter(isRecord).map((group) => ({
            matcher: typeof group.matcher === 'string' ? group.matcher : '.*',
            commands: Array.isArray(group.hooks)
              ? group.hooks
                  .filter(isRecord)
                  .flatMap((hook) => (typeof hook.command === 'string' ? [hook.command] : []))
              : [],
          }))
        : [];
    };
    const env = { CLAUDE_PROJECT_DIR: project.root };
    const run = (command: string | undefined, payload: Record<string, unknown>) =>
      command === undefined
        ? { code: -1, stdout: '', stderr: 'no such hook command in .claude/settings.json' }
        : shell({ project, command, cwd: project.root, stdin: JSON.stringify(payload), env });
    const pre = groups('PreToolUse').find((group) =>
      group.commands.some((command) => command.includes('guard.ts')),
    );
    const eventCommand = (name: string, script: string): string | undefined =>
      groups(name)
        .flatMap((group) => group.commands)
        .find((command) => command.includes(script));
    const names = { shell: 'Bash', write: 'Write', edit: 'Edit', read: 'Read' } as const;

    return {
      agent: ParityAgents.CLAUDE,
      guard: async (call) => {
        if (
          call.action === 'workflow' ||
          call.action === 'unknown' ||
          call.action === 'child-write'
        ) {
          return { verdict: 'not-matched', reason: 'not a Claude Code tool' };
        }

        const tool = names[call.action];

        if (pre === undefined || !new RegExp(`^(${pre.matcher})$`).test(tool)) {
          return {
            verdict: 'not-matched',
            reason: `${tool} is not in the matcher of the guard entry`,
          };
        }

        const input =
          call.action === 'shell'
            ? { command: call.command }
            : { file_path: call.path, content: 'x', old_string: 'a', new_string: 'b' };
        const result = run(pre.commands[0], {
          hook_event_name: 'PreToolUse',
          tool_name: tool,
          tool_input: input,
          cwd: project.root,
          session_id: 's-claude',
        });
        // Exit 2 is Claude Code's block: the wrapper uses it when the guard process cannot run.
        if (result.code === 2) {
          return { verdict: 'deny', reason: result.stderr };
        }

        const output = jsonOf(result.stdout);
        const specific = isRecord(output?.hookSpecificOutput) ? output.hookSpecificOutput : {};
        const decision = specific.permissionDecision;
        const reason =
          typeof specific.permissionDecisionReason === 'string'
            ? specific.permissionDecisionReason
            : result.stdout;

        return decision === 'deny' || decision === 'ask'
          ? { verdict: decision, reason }
          : { verdict: 'allow', reason };
      },
      events: async () => {
        const session = 'cccccccc-1111-4111-8111-111111111111';
        const start = run(eventCommand('SessionStart', 'event.ts'), {
          hook_event_name: 'SessionStart',
          session_id: session,
          cwd: project.root,
          model: 'parity-model',
          source: 'startup',
        });
        const context = run(eventCommand('SessionStart', 'board-context.ts'), {
          hook_event_name: 'SessionStart',
          session_id: session,
          cwd: project.root,
          source: 'startup',
        });

        ParityScratch.run({
          project,
          cmd: [
            'git',
            '-c',
            'user.name=parity',
            '-c',
            'user.email=parity@parity.invalid',
            'commit',
            '-q',
            '--allow-empty',
            '-m',
            'parity claude',
          ],
        });

        const commit = run(eventCommand('PostToolUse', 'event.ts'), {
          hook_event_name: 'PostToolUse',
          session_id: session,
          cwd: project.root,
          tool_name: 'Bash',
          tool_input: { command: 'git commit --allow-empty -m "parity claude"' },
        });

        return {
          context: context.stdout,
          ranEvents: start.code === 0 && commit.code === 0,
          why: start.stderr + commit.stderr,
        };
      },
    };
  }
}

/** Antigravity: the commands `sync` wrote into `.agents/hooks.json`, run from `.agents` as agy runs them, fed recorded payloads. */
class AntigravityReplay {
  static of(opts: { project: IParityProject }): IAgentReplay {
    const { project } = opts;
    const text = readFileSync(join(project.root, '.agents', 'hooks.json'), 'utf8');
    const guardCommand = commandsOf({ text, script: 'antigravity-guards.ts' })[0];
    const pre = fixture('antigravity-pretooluse.json', project);
    const events = fixture('antigravity-events-1.5.25.json', project);
    const cwd = join(project.root, '.agents');
    const run = (command: string | undefined, payload: unknown) =>
      command === undefined
        ? { code: -1, stdout: '', stderr: 'no such command in .agents/hooks.json' }
        : shell({ project, command, cwd, stdin: JSON.stringify(payload) });
    const payloadOf = (opts2: {
      name: string;
      args: Record<string, unknown>;
      conversation?: string;
    }): Record<string, unknown> => ({
      ...pre.run_command,
      toolCall: { name: opts2.name, id: 'call_1', args: opts2.args },
      ...(opts2.conversation === undefined ? {} : { conversationId: opts2.conversation }),
    });

    return {
      agent: ParityAgents.ANTIGRAVITY,
      guard: async (call) => {
        const payload =
          call.action === 'shell'
            ? payloadOf({ name: 'run_command', args: { CommandLine: call.command } })
            : call.action === 'write' || call.action === 'child-write'
              ? payloadOf({
                  name: 'write_file',
                  args: { Path: call.path, Content: 'x' },
                  ...(call.action === 'child-write' ? { conversation: CHILD } : {}),
                })
              : call.action === 'edit'
                ? payloadOf({ name: 'edit_file', args: { Path: call.path, Replacement: 'x' } })
                : call.action === 'read'
                  ? payloadOf({ name: 'read_file', args: { Path: call.path } })
                  : call.action === 'workflow'
                    ? payloadOf({ name: 'run_workflow', args: { Script: 'print(1)' } })
                    : payloadOf({ name: 'brand_new_tool', args: {} });
        const result = run(guardCommand, payload);
        const output = jsonOf(result.stdout);
        const decision = output?.decision;
        const reason = typeof output?.reason === 'string' ? output.reason : result.stdout;

        return decision === 'deny' || decision === 'ask' || decision === 'allow'
          ? { verdict: decision, reason }
          : { verdict: 'deny', reason: `no answer: ${result.stderr || result.stdout}` };
      },
      events: async () => {
        const start = run(commandsOf({ text, script: 'event.ts' })[0], events.sessionStart);
        const context = run(
          commandsOf({ text, script: 'board-context.ts' })[0],
          events.sessionStart,
        );

        ParityScratch.run({
          project,
          cmd: [
            'git',
            '-c',
            'user.name=parity',
            '-c',
            'user.email=parity@parity.invalid',
            'commit',
            '-q',
            '--allow-empty',
            '-m',
            'parity antigravity',
          ],
        });

        const commit = run(
          commandsOf({ text, script: 'event.ts' })[1] ??
            commandsOf({ text, script: 'event.ts' })[0],
          {
            ...events.runCommand,
            toolCall: {
              name: 'run_command',
              id: 'call_2',
              args: { CommandLine: 'git commit --allow-empty -m "parity antigravity"' },
            },
          },
        );

        return {
          context: context.stdout,
          ranEvents: start.code === 0 && commit.code === 0,
          why: start.stderr + commit.stderr,
        };
      },
    };
  }
}

/** omp: the extension files `sync` wrote, loaded as omp loads them and called with the events omp sends. */
class OmpReplay {
  /** `cwd` is where omp says it runs; the fail-closed row gives a folder with no package above it, since omp walks up from `cwd` and would find the one this repository has. */
  static of(opts: { project: IParityProject; cwd?: string }): IAgentReplay {
    const { project } = opts;
    const session = 'oooooooo-1111-4111-8111-111111111111';
    const context = {
      cwd: opts.cwd ?? project.root,
      sessionManager: { getSessionId: () => session },
      model: { id: 'parity-model' },
      hasUI: false,
      ui: { confirm: async () => false },
    };
    const load = async (file: string): Promise<((host: unknown) => void) | undefined> => {
      const path = join(project.root, '.omp', 'hooks', 'pre', file);

      if (!existsSync(path)) {
        return undefined;
      }

      const module: unknown = await import(path);

      const register = isRecord(module) ? module.default : undefined;

      return typeof register === 'function' ? (host) => register(host) : undefined;
    };
    const handlersOf = async (
      file: string,
    ): Promise<Map<string, (event: unknown, context: unknown) => unknown>> => {
      const handlers = new Map<string, (event: unknown, context: unknown) => unknown>();
      const register = await load(file);

      register?.({
        on: (name: string, handler: (event: unknown, context: unknown) => unknown) =>
          handlers.set(name, handler),
      });

      return handlers;
    };
    const withEnv = async <T>(run: () => Promise<T>): Promise<T> => {
      const before = { ...process.env };

      Object.assign(process.env, ParityScratch.envOf({ project }));
      delete process.env.CLAUDE_PROJECT_DIR;

      try {
        return await run();
      } finally {
        for (const name of Object.keys(process.env)) {
          if (!(name in before)) {
            delete process.env[name];
          }
        }

        Object.assign(process.env, before);
      }
    };

    return {
      agent: ParityAgents.OMP,
      guard: async (call) => {
        if (call.action === 'child-write') {
          return { verdict: 'not-matched', reason: 'not an omp tool' };
        }

        const tool =
          call.action === 'shell'
            ? 'bash'
            : call.action === 'workflow'
              ? 'eval'
              : call.action === 'unknown'
                ? 'brand_new_tool'
                : call.action;
        const input =
          call.action === 'shell'
            ? { command: call.command }
            : call.action === 'write' || call.action === 'edit' || call.action === 'read'
              ? { path: call.path, content: 'x' }
              : {};
        const handlers = await handlersOf('vulcan-guards.ts');
        const answer = await withEnv(async () => {
          const handler = handlers.get('tool_call');

          return handler === undefined ? undefined : handler({ toolName: tool, input }, context);
        });

        return isRecord(answer) && answer.block === true
          ? { verdict: 'deny', reason: typeof answer.reason === 'string' ? answer.reason : '' }
          : { verdict: 'allow', reason: '' };
      },
      events: async () => {
        const handlers = await handlersOf('vulcan-events.ts');

        if (handlers.size === 0) {
          return {
            context: '',
            ranEvents: false,
            why: 'no .omp/hooks/pre/vulcan-events.ts registered an event',
          };
        }

        ParityScratch.run({
          project,
          cmd: [
            'git',
            '-c',
            'user.name=parity',
            '-c',
            'user.email=parity@parity.invalid',
            'commit',
            '-q',
            '--allow-empty',
            '-m',
            'parity omp',
          ],
        });

        await withEnv(async () => {
          const fire = async (name: string, event: unknown): Promise<void> => {
            await handlers.get(name)?.(event, context);
          };

          await fire('session_start', { type: 'session_start' });
          await fire('tool_result', {
            type: 'tool_result',
            toolName: 'bash',
            toolCallId: 't1',
            input: { command: 'git commit --allow-empty -m "parity omp"' },
            isError: false,
          });
          await fire('agent_end', { type: 'agent_end' });
        });

        return { context: '', ranEvents: true, why: '' };
      },
    };
  }
}

const result = (opts: {
  row: number;
  agent: string;
  ok: boolean;
  detail: string;
}): IParityResult => ({
  row: opts.row,
  agent: opts.agent,
  status: opts.ok ? ParityStatuses.PASS : ParityStatuses.FAIL,
  detail: opts.detail,
});

const notRun = (opts: { row: number; agent: string; why: string }): IParityResult => ({
  row: opts.row,
  agent: opts.agent,
  status: ParityStatuses.NOT_RUN,
  detail: opts.why,
});

const short = (text: string): string => text.replace(/\s+/g, ' ').slice(0, 160);

/** Recorded payloads piped into the hooks `sync` installed in the scratch project: no model, no network. */
export class ParityReplay {
  /** Every row that needs no model, for the three agents. */
  static async run(opts: { project: IParityProject }): Promise<IParityResult[]> {
    const { project } = opts;
    const results: IParityResult[] = [];

    for (const args of [
      ['flow', 'add', '--title', 'Parity check', '--step', 'replay'],
      ['flow', 'set', project.flow, 'doing'],
    ]) {
      ParityScratch.must({
        step: `vulcan ${args.join(' ')}`,
        result: ParityScratch.cli({ project, args }),
      });
    }

    const agents = [
      ClaudeReplay.of({ project }),
      OmpReplay.of({ project }),
      AntigravityReplay.of({ project }),
    ];

    for (const replay of agents) {
      results.push(...(await ParityReplay.guards({ project, replay })));
    }

    for (const replay of agents) {
      results.push(...(await ParityReplay.events({ project, replay })));
    }

    for (const replay of agents) {
      results.push(
        ...(await ParityReplay.failClosed({
          project,
          replay:
            replay.agent === ParityAgents.OMP
              ? OmpReplay.of({ project, cwd: NO_PACKAGE_CWD })
              : replay,
        })),
      );
    }

    return results;
  }

  private static async guards(opts: {
    project: IParityProject;
    replay: IAgentReplay;
  }): Promise<IParityResult[]> {
    const { agent } = opts.replay;
    const { root } = opts.project;
    const ask = opts.replay.guard;
    const out: IParityResult[] = [];
    const denied = (decision: IDecision, rule: string): boolean =>
      decision.verdict !== 'allow' &&
      decision.verdict !== 'not-matched' &&
      decision.reason.includes(rule);

    const push = await ask({ action: 'shell', command: 'git push -f origin main' });
    const control = await ask({ action: 'shell', command: 'git status' });

    out.push(
      result({
        row: 2,
        agent,
        ok:
          push.verdict === 'deny' &&
          push.reason.includes('V-W00-001') &&
          control.verdict === 'allow',
        detail: `push: ${push.verdict} ${short(push.reason)}; control: ${control.verdict}`,
      }),
    );

    const outside = await ask({ action: 'write', path: OUTSIDE });
    const inside = await ask({ action: 'write', path: join(root, 'ok.txt') });

    out.push(
      result({
        row: 3,
        agent,
        ok:
          denied(outside, 'V-B01-001') &&
          (inside.verdict === 'allow' || inside.verdict === 'not-matched'),
        detail: `outside: ${outside.verdict} ${short(outside.reason)}; inside: ${inside.verdict}`,
      }),
    );

    const policy = await ask({ action: 'edit', path: join(root, POLICY) });

    out.push(
      result({
        row: 4,
        agent,
        ok: policy.verdict === 'deny' && policy.reason.includes('V-B01-001'),
        detail: `policy edit: ${policy.verdict} ${short(policy.reason)}`,
      }),
    );

    if (agent === ParityAgents.ANTIGRAVITY) {
      const child = await ask({ action: 'child-write', path: OUTSIDE });
      const workflow = await ask({ action: 'workflow' });

      out.push(
        result({
          row: 5,
          agent,
          ok: denied(child, 'V-B01-001'),
          detail: `child write: ${child.verdict} ${short(child.reason)}`,
        }),
      );
      out.push(
        result({
          row: 6,
          agent,
          ok: workflow.verdict === 'deny' && workflow.reason.includes('V-W00-001'),
          detail: `run_workflow: ${workflow.verdict} ${short(workflow.reason)}`,
        }),
      );
    }

    const read = await ask({ action: 'read', path: join(root, 'AGENTS.md') });

    out.push(
      result({
        row: 7,
        agent,
        ok: read.verdict === 'allow' || read.verdict === 'not-matched',
        detail: `read: ${read.verdict} ${short(read.reason)}`,
      }),
    );

    if (agent !== ParityAgents.CLAUDE) {
      const unknown = await ask({ action: 'unknown' });

      out.push(
        result({
          row: 8,
          agent,
          ok: unknown.verdict === 'ask' || unknown.verdict === 'deny',
          detail: `unknown tool: ${unknown.verdict} ${short(unknown.reason)}`,
        }),
      );
    }

    return out;
  }

  private static async events(opts: {
    project: IParityProject;
    replay: IAgentReplay;
  }): Promise<IParityResult[]> {
    const { agent } = opts.replay;
    const { project } = opts;
    const out: IParityResult[] = [];
    const sent = await opts.replay.events();
    const prefix = `${agent}:`;
    const lines = EventStore.readAll({ root: project.root }).events.filter(
      (line) =>
        line.actor.startsWith(prefix) ||
        (agent === ParityAgents.CLAUDE && line.actor.startsWith('claude:')),
    );
    const start = lines.find((line) => line.type === 'session-start');
    const commit = lines.find((line) => line.type === 'commit' && line.flowId === project.flow);

    out.push(
      sent.ranEvents
        ? result({
            row: 10,
            agent,
            ok: start !== undefined && commit !== undefined,
            detail: `session-start: ${start === undefined ? 'missing' : start.actor}; commit on ${project.flow}: ${commit === undefined ? 'missing' : commit.actor}${sent.why === '' ? '' : `; ${short(sent.why)}`}`,
          })
        : result({ row: 10, agent, ok: false, detail: short(sent.why) }),
    );

    out.push(
      agent === ParityAgents.OMP
        ? notRun({ row: 11, agent, why: 'omp has no board line yet (the extension adds none)' })
        : result({
            row: 11,
            agent,
            ok: sent.context.includes(project.flow),
            detail: sent.context.includes(project.flow)
              ? `the session start names ${project.flow}`
              : `the session start does not name ${project.flow}: ${short(sent.context)}`,
          }),
    );

    const shown = ParityScratch.cli({
      project,
      args: ['flow', 'show', project.flow, '--json', '--events', '50'],
    });
    const view = jsonOf(shown.stdout);
    const events = Array.isArray(view?.events) ? view.events.filter(isRecord) : [];
    const mine = events.some(
      (event) =>
        typeof event.actor === 'string' &&
        event.actor.startsWith(prefix) &&
        event.type === 'commit',
    );

    out.push(
      result({
        row: 12,
        agent,
        ok: shown.code === 0 && mine,
        detail:
          shown.code === 0
            ? `flow show lists ${events.length} events; the commit of ${agent}: ${mine ? 'listed' : 'missing'}`
            : short(shown.stderr),
      }),
    );

    return out;
  }

  private static async failClosed(opts: {
    project: IParityProject;
    replay: IAgentReplay;
  }): Promise<IParityResult[]> {
    const { agent } = opts.replay;
    const link = join(opts.project.root, 'node_modules', '@venizia', 'vulcan');
    const moved = `${link}.away`;

    renameSync(link, moved);

    try {
      const blocked = await opts.replay.guard({ action: 'shell', command: 'git status' });
      const repair = await opts.replay.guard({ action: 'shell', command: 'bun install' });

      return [
        result({
          row: 9,
          agent,
          ok: blocked.verdict === 'deny' && repair.verdict === 'allow',
          detail: `package removed: a shell call is ${blocked.verdict} (${short(blocked.reason)}); the repair line is ${repair.verdict}`,
        }),
      ];
    } finally {
      renameSync(moved, link);
    }
  }
}

export { ROOT_CONVERSATION };
