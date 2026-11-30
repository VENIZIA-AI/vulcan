import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { ExitCodes, ProjectLayout, TextValue } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import {
  EventConstants,
  EventFlags,
  EventTypes,
  EventSources,
  EventStatuses,
  EventSubcommands,
  FlowFields,
  FlowStates,
  RemovedFlowForms,
} from './common/index.ts';
import type { IEvent, IEventItem } from './common/index.ts';
import { EventActor } from './actor.ts';
import { EventFlow } from './flow.ts';
import { FlowId } from './flow-id.ts';
import { FlowItems } from './flow-items.ts';
import { FlowOrder } from './flow-order.ts';
import { FlowSteps } from './flow-steps.ts';
import { FlowSet } from './flow-set.ts';
import { ProjectKey } from './project-key.ts';
import { EventLog } from './log.ts';
import { EventSettings } from './settings.ts';
import { EventText } from './text.ts';

/** Where the usage is: the command table holds it, and this module is kept free of what the table loads. */
const USAGE = 'usage: bun node_modules/.bin/vulcan help flow (add, set), or help event (add, tail)';

type TFlagValues = Record<string, string>;

/** The kinds of line that, on a flow, `flow set` replaces. */
const FLOW_ANSWERS = new Set<string>([EventTypes.NEEDS_OWNER, EventTypes.DECISION]);

/** A flag that may be given again, and the order of the given ones matters: the lists of a flow line. */
interface IListFlag {
  flag: string;
  value: string;
}

const LIST_FLAGS = new Set<string>([EventFlags.STEP, EventFlags.CHECK, EventFlags.APP]);
/** The flags of `set` that move the flow; `--top` and `--end` stand alone. */
const MOVE_FLAGS: string[] = [EventFlags.TOP, EventFlags.AFTER, EventFlags.END];
const BARE_MOVES = new Set<string>([EventFlags.TOP, EventFlags.END]);
/** The flags of `set` that change the flow line itself, beside the state and the lists. */
const CHANGE_FLAGS = new Set<string>([
  ...FlowFields.TEXTS.map((text) => text.flag),
  EventFlags.DUE,
]);
const SET_LIST_FLAGS = new Set<string>([
  ...LIST_FLAGS,
  EventFlags.DONE,
  EventFlags.DROP,
  EventFlags.OPEN,
]);

/** `vulcan event`: write a line to the agent event log, or read the log. */
export class EventCommand {
  static async run(opts: ICommandContext): Promise<number> {
    const [subcommand, ...given] = opts.args;
    // `set` takes the flow id and the state as words, before any flag.
    const flagAt = given.findIndex((arg) => arg.startsWith('--'));
    const words =
      subcommand === EventSubcommands.SET
        ? given.slice(0, flagAt === -1 ? given.length : flagAt)
        : [];
    const rest = given.slice(words.length);
    const removed = EventCommand.removedOf({ subcommand, args: rest });

    if (removed !== undefined) {
      process.stderr.write(`event: ${removed}\n`);

      return ExitCodes.USAGE;
    }

    const parsed = EventCommand.parse({ args: rest, isSet: subcommand === EventSubcommands.SET });

    if (subcommand === EventSubcommands.SET) {
      const [id, state, ...extra] = words;

      return parsed === undefined || parsed.json || id === undefined || extra.length > 0
        ? EventCommand.usage()
        : EventCommand.set({ cwd: opts.cwd, id, state, ...parsed });
    }

    if (
      parsed === undefined ||
      (subcommand !== EventSubcommands.ADD && subcommand !== EventSubcommands.TAIL)
    ) {
      return EventCommand.usage();
    }

    return subcommand === EventSubcommands.ADD
      ? EventCommand.add({ cwd: opts.cwd, values: parsed.values, lists: parsed.lists })
      : EventCommand.tail({ cwd: opts.cwd, values: parsed.values, json: parsed.json });
  }

  /** The first of `--context` and `--next` that is given and blank. */
  private static blankFlag(opts: { values: TFlagValues }): string | undefined {
    return [EventFlags.CONTEXT, EventFlags.NEXT].find(
      (flag) => opts.values[flag] !== undefined && opts.values[flag].trim() === '',
    );
  }

  /** What replaces a removed command or flag the arguments name; `undefined` when none does. */
  private static removedOf(opts: {
    subcommand: string | undefined;
    args: string[];
  }): string | undefined {
    if (opts.subcommand !== EventSubcommands.ADD) {
      return undefined;
    }

    const isFlow = opts.args[opts.args.indexOf(EventFlags.TYPE) + 1] === EventTypes.FLOW;
    const flag = opts.args.find(
      (arg) => Object.hasOwn(RemovedFlowForms.OF, arg) && (arg !== EventFlags.FLOW || isFlow),
    );

    return flag === undefined
      ? undefined
      : `${flag} is gone${flag === EventFlags.FLOW ? ' from flow add' : ''}, use: ${RemovedFlowForms.OF[flag]}`;
  }

  private static usage(): number {
    process.stderr.write(`event: ${USAGE}\n`);

    return ExitCodes.USAGE;
  }

  /** The agent session that runs this command, for a flow line; nothing in a terminal. */
  private static sessionOf(): { session?: string } {
    const session = process.env[EventConstants.SESSION_ENV];

    return session === undefined || session === '' ? {} : { session };
  }

  /** A stated state and changes of one flow, written as one line or not at all. */
  private static set(opts: {
    cwd: string;
    id: string;
    state: string | undefined;
    values: TFlagValues;
    lists: IListFlag[];
  }): number {
    const { values } = opts;
    const allowed = new Set<string>([
      ...FlowFields.TEXTS.map((text) => text.flag),
      EventFlags.DUE,
      EventFlags.ACTOR,
      EventFlags.DIR,
      ...MOVE_FLAGS,
    ]);
    const stray = [
      ...Object.keys(values).filter((flag) => !allowed.has(flag)),
      ...opts.lists.map((list) => list.flag).filter((flag) => !SET_LIST_FLAGS.has(flag)),
    ].at(0);

    if (stray !== undefined) {
      process.stderr.write(`flow set: does not take ${stray}\n${USAGE}\n`);

      return ExitCodes.USAGE;
    }

    const [flag, second] = MOVE_FLAGS.filter((one) => values[one] !== undefined);

    if (second !== undefined) {
      process.stderr.write(`flow set: give one of ${MOVE_FLAGS.join(', ')}\n${USAGE}\n`);

      return ExitCodes.USAGE;
    }

    const behind = flag === EventFlags.AFTER ? values[flag] : undefined;
    const move =
      flag === undefined ? undefined : { flag, ...(behind === undefined ? {} : { after: behind }) };
    const dir = EventCommand.dirOf(opts);
    const key = EventSettings.keyOf({ root: EventSettings.rootOf({ cwd: opts.cwd }) });
    const actor = EventCommand.actorOf({ values });
    const events = EventLog.read({ dir }).events;
    // A move names flows by the id the board shows; both ids pass the check a change does.
    const named =
      move === undefined ? [] : [opts.id, ...(move.after === undefined ? [] : [move.after])];

    for (const one of named) {
      const checked = FlowSet.flowOf({ events, id: one, key });

      if (!checked.ok) {
        process.stderr.write(`flow set: ${checked.message}\n`);

        return ExitCodes.USAGE;
      }
    }

    const isChange =
      move === undefined ||
      opts.state !== undefined ||
      opts.lists.length > 0 ||
      Object.keys(values).some((one) => CHANGE_FLAGS.has(one));
    const changed = isChange
      ? FlowSet.change({
          events,
          id: opts.id,
          ...(opts.state === undefined ? {} : { state: opts.state }),
          values,
          lists: opts.lists,
          key,
          actor,
          source: EventSources.CLI,
          ...EventCommand.sessionOf(),
        })
      : undefined;

    if (changed !== undefined && !changed.ok) {
      process.stderr.write(`flow set: ${changed.message}\n`);

      return ExitCodes.USAGE;
    }

    const command = `${ProjectLayout.VULCAN_COMMAND} flow set ${opts.id}`;

    // The move is checked on the log with the change in it, before either is written.
    if (move !== undefined) {
      const pending = changed?.event === undefined ? [] : [changed.event];
      const checked = FlowOrder.moved({
        ids: FlowOrder.idsOf({ dir, key, pending }),
        id: opts.id,
        move,
        command,
        key,
      });

      if (!checked.ok) {
        process.stderr.write(`flow set: ${checked.message}\n`);

        return ExitCodes.USAGE;
      }
    }

    if (changed?.event !== undefined) {
      const written = EventCommand.append({ dir, event: changed.event });

      if (written !== ExitCodes.OK) {
        return written;
      }

      // Said only now: the line is in the log.
      for (const note of changed.notes) {
        process.stderr.write(`${note}\n`);
      }

      const after = EventLog.read({ dir }).events;

      if (FlowSet.overlapped({ before: events, after, event: changed.event, key })) {
        const number = changed.notes.length > 0 ? ' and a number said above' : '';

        process.stderr.write(
          `flow set: another change of ${opts.id} may have met this one: this line is in the log, but the list of steps${number} may be wrong${move === undefined ? '' : ', and the flow was not moved'}\n  read the flow on the board or with ${ProjectLayout.VULCAN_COMMAND} event tail --json, then run what is still missing\n`,
        );

        return ExitCodes.USAGE;
      }
    }

    if (move === undefined) {
      // A change that changes nothing writes nothing: the id printed is the line that already says it.
      return EventCommand.printed({ id: changed?.event?.id ?? changed?.last.id ?? opts.id });
    }

    const moved = FlowOrder.write({
      dir,
      id: opts.id,
      move,
      command,
      key,
      actor,
      source: EventSources.CLI,
    });

    if (!moved.ok) {
      process.stderr.write(`flow set: ${moved.message}\n`);

      return ExitCodes.USAGE;
    }

    // Printed as the page numbers them: flows to do or being done.
    const numbered = FlowOrder.shownOf({ dir, key })
      .flatMap((flow) => (flow.order === undefined ? [] : [{ id: flow.id, order: flow.order }]))
      .sort((left, right) => left.order - right.order);

    process.stderr.write(
      `order: ${numbered.map(({ id, order }) => `${order} ${id}`).join(', ')}\n`,
    );

    return EventCommand.printed({ id: opts.id });
  }

  private static actorOf(opts: { values: TFlagValues }): string {
    const given = opts.values[EventFlags.ACTOR];
    const actor =
      given === undefined
        ? EventActor.resolve({
            sessionId: process.env[EventConstants.SESSION_ENV],
            env: process.env,
          })
        : EventActor.clean({ text: given });

    return actor === '' ? EventConstants.UNKNOWN_ACTOR : actor;
  }

  private static printed(opts: { id: string }): number {
    process.stdout.write(`${opts.id}\n`);

    return ExitCodes.OK;
  }

  /** Adds the line to the log and prints `id`. */
  private static write(opts: { dir: string; event: IEvent; id: string }): number {
    const written = EventCommand.append(opts);

    return written === ExitCodes.OK ? EventCommand.printed({ id: opts.id }) : written;
  }

  private static append(opts: { dir: string; event: IEvent }): number {
    try {
      EventLog.append({ dir: opts.dir, event: opts.event });
    } catch (error) {
      process.stderr.write(
        `event: cannot write the log in ${opts.dir}: ${TextValue.messageOf({ error })}\n`,
      );

      return ExitCodes.FAILURE;
    }

    return ExitCodes.OK;
  }

  /** Flags with a value, and `--json`; `undefined` for anything else (the router has already refused unknown flags). */
  private static parse(opts: {
    args: string[];
    /** `set` takes several of each of its list flags, and its moves. */
    isSet: boolean;
  }): { values: TFlagValues; lists: IListFlag[]; json: boolean } | undefined {
    const values: TFlagValues = {};
    const lists: IListFlag[] = [];
    let json = false;

    for (let index = 0; index < opts.args.length; index++) {
      const arg = opts.args[index];

      if (arg === EventFlags.JSON) {
        json = true;
        continue;
      }

      if (opts.isSet && BARE_MOVES.has(arg)) {
        values[arg] = '';
        continue;
      }

      const value = opts.args[index + 1];
      const isList = LIST_FLAGS.has(arg) || (opts.isSet && SET_LIST_FLAGS.has(arg));

      if (
        !arg.startsWith('--') ||
        value === undefined ||
        (!isList && Object.hasOwn(values, arg)) ||
        (isList && EventFlags.KNOWN.has(value))
      ) {
        return undefined;
      }

      if (isList) {
        lists.push({ flag: arg, value });
      } else {
        values[arg] = value;
      }

      index++;
    }

    return { values, lists, json };
  }

  /** The folder to use: `--dir`, else the manifest's `events.dir`, else the project's own. */
  private static dirOf(opts: { cwd: string; values: TFlagValues }): string {
    return EventSettings.dirOf({
      root: EventSettings.rootOf({ cwd: opts.cwd }),
      ...(opts.values[EventFlags.DIR] === undefined
        ? {}
        : { dir: resolve(opts.cwd, opts.values[EventFlags.DIR]) }),
    });
  }

  private static add(opts: { cwd: string; values: TFlagValues; lists: IListFlag[] }): number {
    const { values } = opts;
    const type = values[EventFlags.TYPE];
    const isFlow = type === EventTypes.FLOW;
    // A flow line is named by its title: the title is its summary, and `--summary` is not a second way to say it.
    const summary = isFlow ? values[EventFlags.TITLE] : values[EventFlags.SUMMARY];
    const flow = values[EventFlags.FLOW];

    if (type === undefined || !EventTypes.isValid(type) || type === EventTypes.QUEUE) {
      process.stderr.write(
        `event: ${EventFlags.TYPE} must be one of ${EventTypes.values()
          .filter((value) => value !== EventTypes.QUEUE)
          .join(', ')}\n`,
      );

      return ExitCodes.USAGE;
    }

    if (summary === undefined || summary.trim() === '') {
      process.stderr.write(
        `event: ${isFlow ? EventFlags.TITLE : EventFlags.SUMMARY} needs a short text\n`,
      );

      return ExitCodes.USAGE;
    }

    if (
      isFlow
        ? values[EventFlags.SUMMARY] !== undefined
        : values[EventFlags.TITLE] !== undefined ||
          values[EventFlags.WHY] !== undefined ||
          values[EventFlags.CONTEXT] !== undefined ||
          values[EventFlags.NEXT] !== undefined
    ) {
      process.stderr.write(
        isFlow
          ? `event: a flow line takes ${EventFlags.TITLE}, not ${EventFlags.SUMMARY}\n`
          : `event: ${EventFlags.TITLE}, ${EventFlags.WHY}, ${EventFlags.CONTEXT} and ${EventFlags.NEXT} belong to a flow line only\n`,
      );

      return ExitCodes.USAGE;
    }

    const items = EventCommand.itemsOf({
      lists: opts.lists,
      due: values[EventFlags.DUE],
      isFlow,
    });

    if (!items.ok) {
      process.stderr.write(`event: ${items.message}\n`);

      return ExitCodes.USAGE;
    }

    const blank = EventCommand.blankFlag({ values });

    if (blank !== undefined) {
      process.stderr.write(`event: ${blank} needs a short text, or leave it out\n`);

      return ExitCodes.USAGE;
    }

    const long = isFlow ? FlowSet.textProblem({ values }) : undefined;

    if (long !== undefined) {
      process.stderr.write(`event: ${long}\n`);

      return ExitCodes.USAGE;
    }

    if (flow !== undefined && !EventFlow.isValid({ flow })) {
      process.stderr.write(
        `event: ${EventFlags.FLOW} must look like VULZ-ACME-12 (the id the command printed), got '${flow}'\n`,
      );

      return ExitCodes.USAGE;
    }

    const status = values[EventFlags.STATUS];

    // A decision says which way it went; no other line has a status.
    if (
      type === EventTypes.DECISION
        ? status === undefined || !EventStatuses.isValid(status)
        : status !== undefined
    ) {
      process.stderr.write(
        type === EventTypes.DECISION
          ? `event: a decision needs ${EventFlags.STATUS} <${EventStatuses.values().join('|')}>\n`
          : `event: ${EventFlags.STATUS} belongs to a decision only\n`,
      );

      return ExitCodes.USAGE;
    }

    const dir = EventCommand.dirOf(opts);
    const key = EventSettings.keyOf({ root: EventSettings.rootOf({ cwd: opts.cwd }) });
    const known = EventLog.read({ dir }).events;
    // A flow line with no `--flow` is a new flow, whatever the branch: the branch id only places the other lines of a flow.
    const named = flow ?? (isFlow ? undefined : EventFlow.fromBranch({ cwd: opts.cwd }));
    const placed = EventCommand.flowOf({
      flow: named,
      known,
      key,
      isFlow,
      dir,
      explicit: flow !== undefined,
    });

    if (!placed.ok) {
      return placed.code;
    }

    const { flowId } = placed;

    if (flowId !== undefined && FLOW_ANSWERS.has(type)) {
      // A flow with no flow line has no state to set: the way in is a flow of its own.
      const has = FlowSteps.lastLine({ events: known, flowId, key }) !== undefined;
      const command = `${ProjectLayout.VULCAN_COMMAND} flow set ${has ? flowId : '<the id flow add prints>'}`;
      const first = has
        ? ''
        : `  ${flowId} has no flow line: ${ProjectLayout.VULCAN_COMMAND} flow add --title '<what this work is>'\n`;

      process.stderr.write(
        `event: a question or an answer of a flow is its state, set with flow set\n${first}  ask the owner: ${command} ${FlowStates.ASK} ${EventFlags.NEXT} '<question>'\n  record the answer: ${command} ${FlowStates.DOING} (or ${FlowStates.WAITING}, ${FlowStates.DROPPED})\n`,
      );

      return ExitCodes.USAGE;
    }

    const actor = EventCommand.actorOf({ values });
    const now = Date.now();
    // A new flow is planned until someone states otherwise.
    const event: IEvent = EventLog.build({
      type,
      summary,
      actor,
      source: EventSources.CLI,
      now,
      ...(isFlow
        ? { said: { state: FlowStates.TODO, by: actor, at: new Date(now).toISOString() } }
        : {}),
      ...(flowId === undefined ? {} : { flowId }),
      ...(values[EventFlags.REF] === undefined ? {} : { ref: values[EventFlags.REF] }),
      ...(status === undefined || !EventStatuses.isValid(status) ? {} : { status }),
      ...(values[EventFlags.WHY] === undefined ? {} : { why: values[EventFlags.WHY] }),
      ...(values[EventFlags.CONTEXT] === undefined ? {} : { context: values[EventFlags.CONTEXT] }),
      ...(values[EventFlags.NEXT] === undefined ? {} : { next: values[EventFlags.NEXT] }),
      ...FlowItems.numbered(items),
      ...(items.steps.length + items.checks.length === 0
        ? {}
        : { used: items.steps.length + items.checks.length }),
      apps: items.apps,
      ...(values[EventFlags.DUE] === undefined ? {} : { due: values[EventFlags.DUE] }),
      ...(isFlow ? EventCommand.sessionOf() : {}),
    });

    const numbered = [...(event.steps ?? []), ...(event.checks ?? [])];
    const written = EventCommand.write({
      dir,
      event,
      id: isFlow && flowId !== undefined ? flowId : event.id,
    });

    if (written === ExitCodes.OK && numbered.length > 0) {
      process.stderr.write(`steps and checks: ${FlowItems.listed({ items: numbered })}\n`);
    }

    return written;
  }

  /**
   * The lists of a flow line from the flags, in the order given, and the due date. They belong to a flow line only; a text
   * that is empty or over its limit, too many of them, or a due date that is not a day, is refused (the other texts are
   * cut, but a list an agent restates in full must not lose a word without a word said).
   */
  private static itemsOf(opts: {
    lists: IListFlag[];
    due: string | undefined;
    isFlow: boolean;
  }):
    | { ok: true; steps: IEventItem[]; checks: IEventItem[]; apps: string[] }
    | { ok: false; message: string } {
    const steps: IEventItem[] = [];
    const checks: IEventItem[] = [];
    const apps: string[] = [];

    if (!opts.isFlow && (opts.lists.length > 0 || opts.due !== undefined)) {
      return {
        ok: false,
        message: `${[...LIST_FLAGS, EventFlags.DUE].join(', ')} belong to a flow line only`,
      };
    }

    for (const { flag, value } of opts.lists) {
      const isApp = flag === EventFlags.APP;
      const max = isApp ? EventConstants.APP_TEXT_MAX : EventConstants.ITEM_TEXT_MAX;

      // The text as it will be kept: a text of control characters only is as empty as a blank one.
      if (
        EventText.oneLine({ text: value, max }) === '' ||
        FlowSet.lengthOf({ text: value }) > max
      ) {
        return { ok: false, message: `${flag} needs a text of 1 to ${max} characters` };
      }

      if (flag === EventFlags.STEP) {
        steps.push({ text: value, done: false });
      } else if (flag === EventFlags.CHECK) {
        checks.push({ text: value, done: false });
      } else {
        apps.push(value);
      }
    }

    for (const [flag, count, limit] of [
      [EventFlags.STEP, steps.length, EventConstants.ITEM_COUNT_MAX],
      [EventFlags.CHECK, checks.length, EventConstants.ITEM_COUNT_MAX],
      [EventFlags.APP, apps.length, EventConstants.APP_COUNT_MAX],
    ] as const) {
      if (count > limit) {
        return { ok: false, message: `at most ${limit} of ${flag}, got ${count}` };
      }
    }

    if (opts.due !== undefined && !EventText.isDay({ value: opts.due })) {
      return {
        ok: false,
        message: `${EventFlags.DUE} must be a day such as 2026-11-08, got '${opts.due}'`,
      };
    }

    return { ok: true, steps, checks, apps };
  }

  /**
   * The flow a line belongs to. A flow named with `--flow` must exist (an id is never made up by hand). A flow line that
   * names none starts a new flow with the next number; any other line without `--flow` goes to the flow its branch names,
   * when that exists. The exit code comes back when the line cannot be written.
   */
  private static flowOf(opts: {
    flow: string | undefined;
    known: IEvent[];
    key: string | undefined;
    isFlow: boolean;
    dir: string;
    explicit: boolean;
  }): { ok: true; flowId: string | undefined } | { ok: false; code: number } {
    const { flow, known, key } = opts;

    if (flow !== undefined && FlowId.exists({ events: known, id: flow, key })) {
      return { ok: true, flowId: flow };
    }

    if (flow !== undefined && opts.explicit) {
      const recent = FlowId.recent({ events: known, key, count: EventConstants.FLOW_RECENT_COUNT });

      process.stderr.write(
        `event: no flow ${flow} in the log. ${recent.length === 0 ? 'The log has no flow yet' : `Recent flows: ${recent.join(', ')}`}. Make a new flow with: ${ProjectLayout.VULCAN_COMMAND} flow add ${EventFlags.TITLE} '<what this work is>'\n`,
      );

      return { ok: false, code: ExitCodes.USAGE };
    }

    if (!opts.isFlow) {
      // The branch names a flow the log does not have: the line is kept, under no flow, and the writer is told.
      if (flow !== undefined) {
        process.stderr.write(
          `event: the branch names ${flow}, which has no line in the log: this line carries no flow\n  make one: ${ProjectLayout.VULCAN_COMMAND} flow add --title '<what this work is>', or name a flow with ${EventFlags.FLOW} <id>\n`,
        );
      }

      return { ok: true, flowId: undefined };
    }

    if (key === undefined) {
      process.stderr.write(
        `event: the project has no key for its flows: set project.key in the config (${ProjectKey.MESSAGE}) and run vulcan project sync\n`,
      );

      return { ok: false, code: ExitCodes.USAGE };
    }

    return { ok: true, flowId: FlowId.next({ dir: opts.dir, key }) };
  }

  private static tail(opts: { cwd: string; values: TFlagValues; json: boolean }): number {
    const { values } = opts;
    const since = EventCommand.sinceOf({ value: values[EventFlags.SINCE] });

    if (since === undefined) {
      process.stderr.write(
        `event: ${EventFlags.SINCE} needs a time such as 2026-11-03 or 2026-11-03T09:00:00Z\n`,
      );

      return ExitCodes.USAGE;
    }

    const dir = EventCommand.dirOf(opts);

    // A folder named on purpose that is not there is a typo; the default folder does not exist until the first write.
    if (
      values[EventFlags.DIR] !== undefined &&
      (!existsSync(dir) || !statSync(dir).isDirectory())
    ) {
      process.stderr.write(`event: ${dir} is not a folder\n`);

      return ExitCodes.USAGE;
    }

    const { events, skipped } = EventLog.read({ dir, since });

    for (const event of events) {
      process.stdout.write(
        opts.json
          ? `${JSON.stringify(event)}\n`
          : `${event.ts} ${event.type.padEnd(13)} ${event.actor} ${event.flowId ?? '-'} ${event.summary}\n`,
      );
    }

    if (skipped > 0) {
      process.stderr.write(`event: skipped ${skipped} line(s) that are not events\n`);
    }

    return ExitCodes.OK;
  }

  /** The time to read from: the value, or 24 hours ago; `undefined` when the value is not a time. */
  private static sinceOf(opts: { value: string | undefined }): number | undefined {
    if (opts.value === undefined) {
      return Date.now() - EventConstants.DAY_MS;
    }

    const time = Date.parse(opts.value);

    return Number.isFinite(time) ? time : undefined;
  }
}
