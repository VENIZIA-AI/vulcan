import { ProjectLayout } from '../common/constants.ts';
import type { IListFlag } from './command-args.ts';
import { EventConstants, EventFlags, EventTypes, FlowFields, FlowStates } from './common/index.ts';
import type { IEvent, IEventItem, TFlowState } from './common/index.ts';
import { FlowId } from './flow-id.ts';
import { FlowItems } from './flow-items.ts';
import type { IFlowItems } from './flow-items.ts';
import { FlowSteps } from './flow-steps.ts';
import { EventFlow } from './flow.ts';
import { EventLog } from './log.ts';
import { EventText } from './text.ts';

export type TFlowChange =
  /** `notes` name each step and check the change added, set done, opened again or removed. */
  | { ok: true; event: IEvent | undefined; last: IEvent; notes: string[] }
  | { ok: false; message: string };

/** A step or check by its number, alone or as the full id `<flow id>.<number>`. */
const ITEM_NUMBER = /^(?:(.+)\.)?([1-9][0-9]*)$/;

const CHANGES_OF_ITEMS = new Set<string>([EventFlags.DONE, EventFlags.OPEN, EventFlags.DROP]);

/** The fields of a line that say who wrote it and when, not what the flow is. */
const WHO_AND_WHEN = new Set([
  'id',
  'ts',
  'project',
  'actor',
  'source',
  'session',
  'order',
  'removed',
]);

/**
 * `vulcan flow set`: one change of a flow, checked whole before anything is written. Every refusal says the command that
 * puts it right, with the flow's id when it is known.
 */
export class FlowSet {
  /** Why a text of a flow is refused, in the words of both `flow add` and `flow set`; `undefined` when all are fine. */
  static textProblem(opts: { values: Record<string, string> }): string | undefined {
    for (const { flag, max } of FlowFields.TEXTS) {
      const length = FlowSet.lengthOf({ text: opts.values[flag] ?? '' });

      if (length > max) {
        return `${flag} is ${length} characters, at most ${max}: shorten it and run the command again`;
      }
    }

    return undefined;
  }

  /**
   * The length a text counts as: as given, or as the log would keep it where that is longer, since the mark that
   * replaces a short secret can be longer than the secret and the log would then cut the text.
   */
  static lengthOf(opts: { text: string }): number {
    const kept = EventText.oneLine({ text: opts.text, max: Number.MAX_SAFE_INTEGER });

    return Math.max(Array.from(opts.text).length, Array.from(kept).length);
  }

  /** The flow line of the flow an id names, in either form of the id; or why there is none, with what to run. */
  static flowOf(opts: {
    events: IEvent[];
    id: string;
    key?: string;
  }): { ok: true; last: IEvent } | { ok: false; message: string } {
    const { events, id, key } = opts;
    const add = `${ProjectLayout.VULCAN_COMMAND} flow add --title '<what this work is>'`;
    const last = EventFlow.isValid({ flow: id })
      ? FlowSteps.lastLine({ events, flowId: id, key })
      : undefined;

    if (last !== undefined) {
      return { ok: true, last };
    }

    if (FlowStates.isValid(id)) {
      return {
        ok: false,
        message: `give the flow id before the state\n  ${ProjectLayout.VULCAN_COMMAND} flow set <flow id> ${id}`,
      };
    }

    if (FlowId.exists({ events, id, key })) {
      return {
        ok: false,
        message: `${id} has lines in the log but no flow line, so it has no state to set; those lines stay under it. Make a flow for the work:\n  ${add}`,
      };
    }

    const recent = FlowId.recent({ events, key, count: EventConstants.FLOW_RECENT_COUNT });

    return {
      ok: false,
      message: `no flow ${id} in the log. ${recent.length === 0 ? 'The log has no flow yet' : `Recent flows: ${recent.join(', ')}`}\n  ${add}`,
    };
  }

  /** The line that makes the change, `undefined` when it changes nothing; or why the whole change is refused. */
  static change(opts: {
    events: IEvent[];
    id: string;
    state?: string;
    values: Record<string, string>;
    lists: IListFlag[];
    key?: string;
    actor: string;
    source: string;
    session?: string;
    now?: number;
  }): TFlowChange {
    const { id, values, lists, state } = opts;
    const command = `${ProjectLayout.VULCAN_COMMAND} flow set ${EventFlow.isValid({ flow: id }) ? id : '<flow id>'}`;

    const fail = (message: string): TFlowChange => {
      return { ok: false, message };
    };

    if (state !== undefined && !FlowStates.isValid(state)) {
      return fail(
        `'${state}' is not a state: use one of ${FlowStates.values().join(', ')}\n  ${command} doing`,
      );
    }

    const found = FlowSet.flowOf({ events: opts.events, id, key: opts.key });

    if (!found.ok) {
      return fail(found.message);
    }

    const { last } = found;

    const problem =
      FlowSet.textProblem({ values }) ??
      FlowSet.listProblem({ lists }) ??
      FlowSet.valueProblem({ values });

    if (problem !== undefined) {
      return fail(problem);
    }

    if (state === undefined && lists.length === 0 && FlowSet.fieldFlags({ values }).length === 0) {
      return fail(
        `nothing to change: give a state (${FlowStates.values().join(', ')}) or a change\n  ${command} doing`,
      );
    }

    const next = values[EventFlags.NEXT];
    const isNoQuestion =
      next === undefined
        ? state === FlowStates.ASK
        : EventText.oneLine({ text: next, max: EventConstants.SUMMARY_MAX }) === '';
    // What the flow is after the change: the state given, else the one it has.
    const after = state ?? last.said?.state;

    if (after === FlowStates.ASK && isNoQuestion) {
      return fail(
        `ask needs the question for the owner\n  ${command} ask ${EventFlags.NEXT} '<question>'`,
      );
    }

    const lines = opts.events.filter((event) => {
      return (
        event.type === EventTypes.FLOW &&
        event.flowId !== undefined &&
        FlowId.canon({ id: event.flowId, key: opts.key }) === FlowId.canon({ id, key: opts.key })
      );
    });
    // The flow as it is, with the numbers it showed: what this change starts from, and stores.
    const held = FlowItems.numbered(last);
    const heldUsed = FlowItems.highest({ lines: [...lines, last] });
    const items = FlowSet.itemsOf({
      held,
      used: heldUsed,
      flowId: FlowId.canon({ id, key: opts.key }),
      key: opts.key,
      lists,
      command,
    });

    if (!items.ok) {
      return fail(items.message);
    }

    const { steps, checks, used } = items;
    const open = steps.filter((step) => {
      return !step.done;
    });

    if (after === FlowStates.DONE && open.length > 0) {
      // What the change asked for, said again with a new state; a change of a field alone asks for neither.
      const asked = new Set(
        lists.map(({ flag }) => {
          return flag;
        }),
      );
      const goesOn = asked.has(EventFlags.OPEN)
        ? ` ${EventFlags.OPEN} <number>`
        : asked.has(EventFlags.STEP)
          ? ` ${EventFlags.STEP} '<text>'`
          : '';
      // No number is filled in: which step is finished, removed or opened is for the writer to say.
      const fix =
        state === FlowStates.DONE
          ? `  finish one: ${command} done ${EventFlags.DONE} <number>\n  or remove one no longer needed: ${command} done ${EventFlags.DROP} <number>`
          : `  the flow is done: say it goes on: ${command} doing${goesOn}`;

      return fail(
        `done is refused while ${open.length} step(s) are open: ${FlowItems.listed({ items: open })}\n${fix}`,
      );
    }

    // The new line is the latest one of the flow, also after a line stamped by a clock that is ahead.
    const now = EventLog.timeAfter({ now: opts.now ?? Date.now(), ts: last.ts });
    const said: TFlowState | undefined = state;
    const apps = FlowSet.appsOf({ last, lists });

    if (apps !== undefined && apps.length > EventConstants.APP_COUNT_MAX) {
      return fail(
        `at most ${EventConstants.APP_COUNT_MAX} apps, got ${apps.length}; clear them first\n  ${command} ${EventFlags.APP} ''`,
      );
    }

    // A statement is later than the one it replaces, also when a clock that is ahead stamped that one.
    const statedAt = EventLog.timeAfter({ now, ts: last.said?.at });

    if (!EventLog.isLineTime({ time: now }) || !EventLog.isLineTime({ time: statedAt })) {
      return fail('no later time is left after the lines of this flow: nothing was written');
    }

    const at = new Date(statedAt).toISOString();
    const event = FlowSteps.continued({
      last,
      steps,
      actor: opts.actor,
      source: opts.source,
      now,
      checks,
      ...(used === 0 ? {} : { used }),
      ...(apps === undefined ? {} : { apps }),
      ...(items.removed.length === 0 ? {} : { removed: items.removed }),
      ...(values[EventFlags.TITLE] === undefined ? {} : { title: values[EventFlags.TITLE] }),
      ...(values[EventFlags.WHY] === undefined ? {} : { why: values[EventFlags.WHY] }),
      ...(values[EventFlags.CONTEXT] === undefined ? {} : { context: values[EventFlags.CONTEXT] }),
      ...(values[EventFlags.NEXT] === undefined ? {} : { next: values[EventFlags.NEXT] }),
      ...(values[EventFlags.REF] === undefined ? {} : { ref: values[EventFlags.REF] }),
      ...(values[EventFlags.DUE] === undefined ? {} : { due: values[EventFlags.DUE] }),
      ...(said === undefined ? {} : { said: { state: said, by: opts.actor, at } }),
      ...(opts.session === undefined ? {} : { session: opts.session }),
    });

    return {
      ok: true,
      last,
      notes: items.notes,
      event:
        said === undefined &&
        FlowSet.isUnchanged({
          event,
          last: {
            ...last,
            ...(held.steps.length === 0 ? {} : { steps: held.steps }),
            ...(held.checks.length === 0 ? {} : { checks: held.checks }),
            ...(heldUsed === 0 ? {} : { used: heldUsed }),
          },
        })
          ? undefined
          : event,
    };
  }

  /** The flags given that change a field of the flow. */
  private static fieldFlags(opts: { values: Record<string, string> }): string[] {
    return [
      ...FlowFields.TEXTS.map((text) => {
        return text.flag;
      }),
      EventFlags.DUE,
    ].filter((flag) => {
      return opts.values[flag] !== undefined;
    });
  }

  private static valueProblem(opts: { values: Record<string, string> }): string | undefined {
    const empty = FlowFields.TEXTS.find(({ flag, clears }) => {
      return !clears && opts.values[flag]?.trim() === '';
    });

    if (empty !== undefined) {
      return `${empty.flag} needs a text: it cannot be cleared`;
    }

    const due = opts.values[EventFlags.DUE];

    return due === undefined || due === '' || EventText.isDay({ value: due })
      ? undefined
      : `${EventFlags.DUE} must be a day such as 2026-11-08, or empty to clear it, got '${due}'`;
  }

  private static listProblem(opts: { lists: IListFlag[] }): string | undefined {
    for (const { flag, value } of opts.lists) {
      const isApp = flag === EventFlags.APP;
      const max = isApp ? EventConstants.APP_TEXT_MAX : EventConstants.ITEM_TEXT_MAX;
      const length = FlowSet.lengthOf({ text: value });

      // An empty app clears the apps.
      if (isApp && value === '') {
        continue;
      }

      if (EventText.oneLine({ text: value, max }) === '' || length > max) {
        return `${flag} needs a text of 1 to ${max} characters, got ${length}`;
      }
    }

    return undefined;
  }

  /** The apps after the change: each given one is added, an empty one clears them; `undefined` when none is given. */
  private static appsOf(opts: { last: IEvent; lists: IListFlag[] }): string[] | undefined {
    const given = opts.lists.filter(({ flag }) => {
      return flag === EventFlags.APP;
    });

    return given.length === 0
      ? undefined
      : given.reduce<string[]>((apps, { value }) => {
          // Compared as the log keeps them.
          const app = EventText.oneLine({ text: value, max: EventConstants.APP_TEXT_MAX });

          return value === '' ? [] : apps.includes(app) ? apps : [...apps, app];
        }, opts.last.apps ?? []);
  }

  /**
   * The steps and checks after the change: first what is added, with the next numbers, then what is set done, opened
   * again or removed, in the order given.
   */
  private static itemsOf(opts: {
    held: IFlowItems;
    used: number;
    flowId: string;
    key?: string;
    lists: IListFlag[];
    command: string;
  }):
    | ({ ok: true; used: number; removed: string[]; notes: string[] } & IFlowItems)
    | { ok: false; message: string } {
    const { lists, command, flowId, key } = opts;
    let { steps, checks } = opts.held;
    let { used } = opts;
    const removed: string[] = [];
    const notes: string[] = [];

    for (const { flag, value } of lists) {
      if (flag !== EventFlags.STEP && flag !== EventFlags.CHECK) {
        continue;
      }

      const isStep = flag === EventFlags.STEP;
      const text = EventText.oneLine({ text: value, max: EventConstants.ITEM_TEXT_MAX });

      used += 1;

      if (used > EventConstants.ITEM_NUMBER_MAX) {
        return { ok: false, message: `${flowId} has no number left for a new step or check` };
      }

      const item = { text, done: false, n: used };

      notes.push(`added: ${isStep ? 'step' : 'check'} ${used} ${text}`);
      steps = isStep ? [...steps, item] : steps;
      checks = isStep ? checks : [...checks, item];
    }

    const itemLists = lists.filter((one) => {
      return CHANGES_OF_ITEMS.has(one.flag);
    });

    for (const { flag, value } of itemLists) {
      const [, flow, digits] = ITEM_NUMBER.exec(value.trim()) ?? [];
      const isOurs = flow === undefined || FlowId.canon({ id: flow, key }) === flowId;
      const all = [...steps, ...checks];
      const item = isOurs
        ? all.find(({ n }) => {
            return n === Number(digits);
          })
        : undefined;

      if (item === undefined) {
        const hasNone = all.length === 0;
        const has = hasNone ? 'It has none' : `It has: ${FlowItems.listed({ items: all })}`;
        const fix = hasNone ? `${EventFlags.STEP} '<text>'` : `${flag} <number>`;

        return {
          ok: false,
          message: `${flag} ${value}: ${flowId} has no step or check with that number. ${has}\n  ${command} ${fix}`,
        };
      }

      const isStep = steps.includes(item);

      const change = (list: IEventItem[]): IEventItem[] => {
        return flag === EventFlags.DROP
          ? list.filter((one) => {
              return one !== item;
            })
          : list.map((one) => {
              return one === item ? { ...one, done: flag === EventFlags.DONE } : one;
            });
      };

      const what =
        flag === EventFlags.DROP ? 'removed' : flag === EventFlags.DONE ? 'done' : 'opened again';

      notes.push(`${what}: ${isStep ? 'step' : 'check'} ${item.n} ${item.text}`);
      steps = change(steps);
      checks = change(checks);

      if (flag === EventFlags.DROP) {
        removed.push(item.text);
      }
    }

    const over = [
      ['steps', steps.length],
      ['checks', checks.length],
    ] as const;
    const full = over.find(([, count]) => {
      return count > EventConstants.ITEM_COUNT_MAX;
    });

    if (full !== undefined) {
      return {
        ok: false,
        message: `at most ${EventConstants.ITEM_COUNT_MAX} ${full[0]}, got ${full[1]}\n  ${command} ${EventFlags.DROP} <number of one no longer needed>`,
      };
    }

    return { ok: true, steps, checks, used, removed, notes };
  }

  /**
   * Whether another change of the flow may have met this one: a line of the flow the writer had not read is in the log
   * after `event` was written. It can be a line whose writer had seen `event`; a line written after this look is not seen.
   */
  static overlapped(opts: {
    before: IEvent[];
    after: IEvent[];
    event: IEvent;
    key?: string;
  }): boolean {
    const { event, key } = opts;

    const flow = (line: IEvent): string => {
      return FlowId.canon({ id: line.flowId ?? '', key });
    };

    const read = new Set(
      opts.before.map((line) => {
        return line.id;
      }),
    );

    return opts.after.some((line) => {
      return (
        line.type === EventTypes.FLOW &&
        line.id !== event.id &&
        !read.has(line.id) &&
        flow(line) === flow(event)
      );
    });
  }

  private static isUnchanged(opts: { event: IEvent; last: IEvent }): boolean {
    const content = (event: IEvent): string => {
      return JSON.stringify(
        Object.entries(event)
          .filter(([field]) => {
            return !WHO_AND_WHEN.has(field);
          })
          .sort(([left], [right]) => {
            return left.localeCompare(right);
          }),
      );
    };

    return content(opts.event) === content(opts.last);
  }
}
