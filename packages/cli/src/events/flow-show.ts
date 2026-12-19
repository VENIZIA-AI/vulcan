import { ExitCodes, ProjectLayout } from '../common/index.ts';
import { EventConstants, EventFlags, FlowStates } from './common/index.ts';
import type { TFlowState } from './common/index.ts';
import { EventFlow } from './flow.ts';
import { FlowAliases } from './flow-aliases.ts';
import { FlowId } from './flow-id.ts';
import { FlowState } from './flow-state.ts';
import { FlowSteps } from './flow-steps.ts';
import { FlowFold } from './fold/index.ts';
import type { IFoldedFlow } from './fold/index.ts';
import { EventSettings } from './settings.ts';
import { EventStoreError } from './store-error.ts';
import { EventStore } from './store.ts';

const DEFAULT_EVENTS = 10;

const NEAREST = 5;

/** A flow id of any project, numbered or temporary: its key. */
const FOREIGN_ID = /^VULZ-([A-Z0-9]{2,8})-/;

export interface IFlowStep {
  text: string;
  isDone: boolean;
  n?: number;
}

export interface IFlowEventLine {
  at: string;
  type: string;
  actor: string;
  summary: string;
}

/** One flow as `flow show` prints it; the keys are fixed, and every time is ISO 8601 in UTC. */
export interface IFlowView {
  id: string;
  title: string;
  state: TFlowState;
  since: string;
  owner: string;
  why?: string;
  context?: string;
  next?: string;
  steps: IFlowStep[];
  checks: IFlowStep[];
  position?: number;
  links: string[];
  events: IFlowEventLine[];
}

export type TFlowShowResult =
  | { isFound: true; view: IFlowView }
  | { isFound: false; isUnknownId: boolean; why: string; nearest: string[] };

/** `vulcan flow show [<flow id>] [--json] [--events <n>]`: one flow as the board folds it. Reads the log; writes nothing. */
export class FlowShow {
  static run(opts: {
    cwd: string;
    args: string[];
    env?: Record<string, string | undefined>;
  }): number {
    const parsed = FlowShow.parse({ args: opts.args });

    if (parsed === undefined) {
      process.stderr.write(
        `flow show: usage: ${ProjectLayout.VULCAN_COMMAND} flow show [<flow id>] [${EventFlags.JSON}] [${EventFlags.EVENTS} <n>]\n`,
      );

      return ExitCodes.USAGE;
    }

    const root = EventSettings.rootOf({ cwd: opts.cwd });

    if (!EventStore.exists({ root })) {
      process.stderr.write('flow show: no events yet: vulz.db does not exist\n');

      return ExitCodes.FAILURE;
    }

    try {
      const result = FlowShow.view({
        root,
        cwd: opts.cwd,
        events: parsed.events,
        env: opts.env ?? process.env,
        ...(parsed.id === undefined ? {} : { id: parsed.id }),
      });

      if (!result.isFound) {
        const list = result.nearest.length === 0 ? '' : `\n  nearest: ${result.nearest.join(', ')}`;

        process.stderr.write(`flow show: ${result.why}${list}\n`);

        return result.isUnknownId ? ExitCodes.USAGE : ExitCodes.FAILURE;
      }

      process.stdout.write(FlowShow.render({ view: result.view, isJSON: parsed.isJSON }));

      return ExitCodes.OK;
    } catch (error) {
      if (error instanceof EventStoreError) {
        process.stderr.write(`flow show: ${error.message}\n`);

        return ExitCodes.FAILURE;
      }

      throw error;
    }
  }

  /**
   * The flow to show: `id`, else the flow of this session (Claude Code only: it is the one agent that sets
   * `CLAUDE_CODE_SESSION_ID`), else the flow the branch names, else the only flow that is being done.
   */
  static view(opts: {
    root: string;
    cwd: string;
    id?: string;
    events: number;
    env: Record<string, string | undefined>;
  }): TFlowShowResult {
    const { events: known } = EventStore.readAll({ root: opts.root });
    const key = EventSettings.keyOf({ root: opts.root });

    const isOver = (flowId: string): boolean => {
      return FlowState.isClosed({ events: known, flowId, key });
    };

    const doing = FlowState.doingOf({ events: known, key });
    const recent = FlowId.recent({ events: known, key, count: NEAREST });
    const id =
      opts.id ??
      FlowSteps.lastOpenedBy({
        events: known,
        session: opts.env[EventConstants.SESSION_ENV],
        isOver,
      }) ??
      EventFlow.fromBranch({ cwd: opts.cwd }) ??
      (doing.length === 1 ? doing[0] : undefined);

    if (id === undefined) {
      return {
        isFound: false,
        isUnknownId: false,
        why:
          doing.length === 0
            ? 'no flow is being done: name one'
            : 'more than one flow is being done: name one',
        nearest: doing.length === 0 ? recent : doing,
      };
    }

    const wanted = FlowAliases.resolve({ events: known, id: FlowId.canon({ id, key }) });
    const foreign = FOREIGN_ID.exec(wanted)?.[1];

    if (foreign !== undefined && key !== undefined && foreign !== key) {
      return {
        isFound: false,
        isUnknownId: true,
        why: `${wanted} belongs to the project ${foreign}, not ${key}`,
        nearest: recent,
      };
    }

    const read = FlowFold.fromLog({ events: known });
    const flow = FlowFold.fold({
      events: read.events.map((event) => {
        return {
          ...event,
          flowId: FlowId.canon({ id: event.flowId, key }),
        };
      }),
      owner: '',
      ...(read.queue === undefined ? {} : { queue: read.queue }),
    }).flows.find((one) => {
      return one.id === wanted;
    });

    return flow === undefined
      ? { isFound: false, isUnknownId: true, why: `no flow ${wanted} in the log`, nearest: recent }
      : { isFound: true, view: FlowShow.viewOf({ flow, count: opts.events }) };
  }

  static render(opts: { view: IFlowView; isJSON: boolean }): string {
    const { view } = opts;

    if (opts.isJSON) {
      return `${JSON.stringify(view)}\n`;
    }

    const fields = [
      `state: ${view.state} since ${view.since}`,
      `owner: ${view.owner}`,
      ...(view.position === undefined ? [] : [`place in the work order: ${view.position}`]),
      ...(view.why === undefined ? [] : [`why: ${view.why}`]),
      ...(view.context === undefined ? [] : [`context: ${view.context}`]),
      ...(view.next === undefined ? [] : [`next: ${view.next}`]),
    ];
    const steps = view.steps.map((step) => {
      return `  [${step.isDone ? 'x' : ' '}] ${step.n ?? '-'} ${step.text}`;
    });
    const checks = view.checks.map((check) => {
      return `  [${check.isDone ? 'x' : ' '}] ${check.n ?? '-'} ${check.text}`;
    });
    const lines = view.events.map((event) => {
      return `  ${event.at} ${event.type.padEnd(8)} ${event.actor} ${event.summary}`;
    });

    return `${[
      `${view.id}  ${view.title}`,
      ...fields,
      ...(steps.length === 0 ? [] : ['steps:', ...steps]),
      ...(checks.length === 0 ? [] : ['checks:', ...checks]),
      ...(view.links.length === 0 ? [] : [`links: ${view.links.join(', ')}`]),
      ...(lines.length === 0 ? [] : [`last ${lines.length} events:`, ...lines]),
    ].join('\n')}\n`;
  }

  private static viewOf(opts: { flow: IFoldedFlow; count: number }): IFlowView {
    const { flow } = opts;
    const links = new Set<string>();

    for (const event of flow.events) {
      if (event.ref?.pr !== undefined) {
        links.add(`${event.ref.repo ?? ''}#${event.ref.pr}`);
      }
    }

    const last = flow.events.at(-1);

    return {
      id: flow.id,
      title: flow.title,
      state: flow.state,
      since: flow.said?.at ?? last?.ts ?? '',
      owner: flow.said?.by ?? flow.holder,
      ...(flow.why === undefined ? {} : { why: flow.why }),
      ...(flow.context === undefined ? {} : { context: flow.context }),
      ...(flow.next === undefined ? {} : { next: flow.next }),
      steps: (flow.steps ?? []).map((step) => {
        return {
          text: step.text,
          isDone: step.done,
          ...(step.n === undefined ? {} : { n: step.n }),
        };
      }),
      checks: (flow.checks ?? []).map((check) => {
        return {
          text: check.text,
          isDone: check.done,
          ...(check.n === undefined ? {} : { n: check.n }),
        };
      }),
      ...(flow.place === undefined ? {} : { position: flow.place + 1 }),
      links: [...links],
      events: flow.events.slice(Math.max(0, flow.events.length - opts.count)).map((event) => {
        return {
          at: event.ts,
          type: event.action,
          actor: event.actor,
          summary: event.summary,
        };
      }),
    };
  }

  /** The words of the command: at most one flow id, `--json`, `--events <n>`; `undefined` for anything else. */
  private static parse(opts: {
    args: string[];
  }): { id?: string; isJSON: boolean; events: number } | undefined {
    let id: string | undefined;
    let isJSON = false;
    let events = DEFAULT_EVENTS;

    for (let index = 0; index < opts.args.length; index++) {
      const arg = opts.args[index];

      if (arg === EventFlags.JSON) {
        isJSON = true;
      } else if (arg === EventFlags.EVENTS) {
        const value = opts.args[++index] ?? '';

        if (!/^\d{1,4}$/.test(value)) {
          return undefined;
        }

        events = Number(value);
      } else if (arg.startsWith('--') || id !== undefined || FlowStates.isValid(arg)) {
        return undefined;
      } else {
        id = arg;
      }
    }

    return { ...(id === undefined ? {} : { id }), isJSON, events };
  }
}
