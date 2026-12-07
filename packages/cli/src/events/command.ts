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
} from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { EventActor } from './actor.ts';
import { EventCommandArgs } from './command-args.ts';
import type { IListFlag, TFlagValues } from './command-args.ts';
import { EventFlow } from './flow.ts';
import { FlowId } from './flow-id.ts';
import { FlowItems } from './flow-items.ts';
import { FlowOrder } from './flow-order.ts';
import { FlowSteps } from './flow-steps.ts';
import { FlowSet } from './flow-set.ts';
import { FlowShow } from './flow-show.ts';
import { ProjectKey } from './project-key.ts';
import { EventLog } from './log.ts';
import { EventStore } from './store.ts';
import { VulzLogger } from './vulz-logger.ts';
import { PostCommitEvent } from './post-commit.ts';
import { EventSettings } from './settings.ts';

/** Where the usage is: the command table holds it, and this module is kept free of what the table loads. */
const USAGE = 'usage: bun node_modules/.bin/vulcan help flow (add, set), or help event (add, tail)';

/** The kinds of line that, on a flow, `flow set` replaces. */
const FLOW_ANSWERS = new Set<string>([EventTypes.NEEDS_OWNER, EventTypes.DECISION]);

/** The flags of `set` that move the flow; `--top` and `--end` stand alone. */
const MOVE_FLAGS: string[] = [EventFlags.TOP, EventFlags.AFTER, EventFlags.END];
/** The flags of `set` that change the flow line itself, beside the state and the lists. */
const CHANGE_FLAGS = new Set<string>([
  ...FlowFields.TEXTS.map((text) => text.flag),
  EventFlags.DUE,
]);

/** `vulcan event`: write a line to the agent event log, or read the log. */
export class EventCommand {
  static async run(opts: ICommandContext): Promise<number> {
    const [subcommand, ...given] = opts.args;

    // The git hook runs this: it writes nothing to the terminal and its exit code is never a failure.
    if (subcommand === EventSubcommands.COMMIT_HOOK) {
      const value = (flag: string): string | undefined => {
        const at = given.indexOf(flag);

        return at === -1 ? undefined : given[at + 1];
      };

      const repo = value(EventFlags.REPO);
      const sha = value(EventFlags.SHA);

      if (repo !== undefined && sha !== undefined) {
        PostCommitEvent.run({
          root: opts.cwd,
          top: repo,
          sha,
          branch: value(EventFlags.BRANCH) ?? '',
          env: process.env,
        });
      }

      return ExitCodes.OK;
    }

    if (subcommand === EventSubcommands.SHOW) {
      return FlowShow.run({ cwd: opts.cwd, args: given });
    }

    // `set` takes the flow id and the state as words, before any flag.
    const flagAt = given.findIndex((arg) => arg.startsWith('--'));
    const words =
      subcommand === EventSubcommands.SET
        ? given.slice(0, flagAt === -1 ? given.length : flagAt)
        : [];
    const rest = given.slice(words.length);
    const removed = EventCommandArgs.removedOf({ subcommand, args: rest });

    if (rest.includes(EventFlags.DIR)) {
      process.stderr.write(`event: ${EventFlags.DIR} is gone: ${EventConstants.DIR_GONE}\n`);

      return ExitCodes.USAGE;
    }

    if (removed !== undefined) {
      process.stderr.write(`event: ${removed}\n`);

      return ExitCodes.USAGE;
    }

    const parsed = EventCommandArgs.parse({
      args: rest,
      isSet: subcommand === EventSubcommands.SET,
    });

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
      ...MOVE_FLAGS,
    ]);
    const stray = [
      ...Object.keys(values).filter((flag) => !allowed.has(flag)),
      ...opts.lists
        .map((list) => list.flag)
        .filter((flag) => !EventCommandArgs.SET_LIST_FLAGS.has(flag)),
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

    const root = EventSettings.rootOf({ cwd: opts.cwd });
    const key = EventSettings.keyOf({ root });
    const actor = EventCommand.actorOf({ values });
    const events = EventStore.readAll({ root }).events;
    const current = (one: string): string => FlowId.current({ events, id: one, key });
    const id = current(opts.id);
    const behind = flag === EventFlags.AFTER ? current(values[flag] ?? '') : undefined;
    const move =
      flag === undefined ? undefined : { flag, ...(behind === undefined ? {} : { after: behind }) };
    // A move names flows by the id the board shows; both ids pass the check a change does.
    const named = move === undefined ? [] : [id, ...(move.after === undefined ? [] : [move.after])];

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
          id,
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

    const command = `${ProjectLayout.VULCAN_COMMAND} flow set ${id}`;

    // The move is checked on the log with the change in it, before either is written.
    if (move !== undefined) {
      const pending = changed?.event === undefined ? [] : [changed.event];
      const checked = FlowOrder.moved({
        ids: FlowOrder.idsOf({ root, key, pending }),
        id,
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
      const written = EventCommand.append({ root, event: changed.event });

      if (written !== ExitCodes.OK) {
        return written;
      }

      // Said only now: the line is in the log.
      for (const note of changed.notes) {
        process.stderr.write(`${note}\n`);
      }

      const after = EventStore.readAll({ root }).events;

      if (FlowSet.overlapped({ before: events, after, event: changed.event, key })) {
        const number = changed.notes.length > 0 ? ' and a number said above' : '';

        process.stderr.write(
          `flow set: another change of ${id} may have met this one: this line is in the log, but the list of steps${number} may be wrong${move === undefined ? '' : ', and the flow was not moved'}\n  read the flow on the board or with ${ProjectLayout.VULCAN_COMMAND} event tail --json, then run what is still missing\n`,
        );

        return ExitCodes.USAGE;
      }
    }

    if (move === undefined) {
      // A change that changes nothing writes nothing: the id printed is the line that already says it.
      return EventCommand.printed({ id: changed?.event?.id ?? changed?.last.id ?? id });
    }

    const moved = FlowOrder.write({
      root,
      id,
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
    const numbered = FlowOrder.shownOf({ root, key })
      .flatMap((flow) => (flow.order === undefined ? [] : [{ id: flow.id, order: flow.order }]))
      .sort((left, right) => left.order - right.order);

    process.stderr.write(`order: ${numbered.map((one) => `${one.order} ${one.id}`).join(', ')}\n`);

    return EventCommand.printed({ id });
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
  private static write(opts: { root: string; event: IEvent; id: string }): number {
    const written = EventCommand.append(opts);

    return written === ExitCodes.OK ? EventCommand.printed({ id: opts.id }) : written;
  }

  private static append(opts: { root: string; event: IEvent }): number {
    try {
      VulzLogger.commit({ root: opts.root, source: EventSources.CLI, events: [opts.event] });
    } catch (error) {
      process.stderr.write(
        `event: cannot write the log of ${opts.root}: ${TextValue.messageOf({ error })}\n`,
      );

      return ExitCodes.FAILURE;
    }

    return ExitCodes.OK;
  }

  private static add(opts: { cwd: string; values: TFlagValues; lists: IListFlag[] }): number {
    const { values } = opts;
    const type = values[EventFlags.TYPE];
    const isFlow = type === EventTypes.FLOW;
    // A flow line is named by its title: the title is its summary, and `--summary` is not a second way to say it.
    const summary = isFlow ? values[EventFlags.TITLE] : values[EventFlags.SUMMARY];
    const flow = values[EventFlags.FLOW];

    if (type === undefined || !EventTypes.isValid(type) || EventTypes.RESERVED.includes(type)) {
      process.stderr.write(
        `event: ${EventFlags.TYPE} must be one of ${EventTypes.addable().join(', ')}\n`,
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

    const items = EventCommandArgs.itemsOf({
      lists: opts.lists,
      due: values[EventFlags.DUE],
      isFlow,
    });

    if (!items.ok) {
      process.stderr.write(`event: ${items.message}\n`);

      return ExitCodes.USAGE;
    }

    const blank = EventCommandArgs.blankFlag({ values });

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

    const root = EventSettings.rootOf({ cwd: opts.cwd });
    const key = EventSettings.keyOf({ root });
    const known = EventStore.readAll({ root }).events;
    // A flow line with no `--flow` is a new flow, whatever the branch: the branch id only places the other lines of a flow.
    const named = flow ?? (isFlow ? undefined : EventFlow.fromBranch({ cwd: opts.cwd }));
    const placed = EventCommand.flowOf({
      flow: named,
      known,
      key,
      isFlow,
      root,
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
      root,
      event,
      id: isFlow && flowId !== undefined ? flowId : event.id,
    });

    if (written === ExitCodes.OK && numbered.length > 0) {
      process.stderr.write(`steps and checks: ${FlowItems.listed({ items: numbered })}\n`);
    }

    return written;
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
    root: string;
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

    return { ok: true, flowId: FlowId.next({ root: opts.root, key }) };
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

    const root = EventSettings.rootOf({ cwd: opts.cwd });
    const { events, skipped } = EventStore.readAll({ root, since });

    // A read brings the alias lines from before its window along; they are not part of what was asked for.
    for (const event of events.filter((one) => Date.parse(one.ts) >= since)) {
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
