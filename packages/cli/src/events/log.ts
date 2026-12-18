import { JSONValue } from '../common/json.ts';
import { RecordValue } from '../common/record.ts';
import {
  ClaudeHookEvents,
  EventConstants,
  EventTypes,
  EventStatuses,
  FlowStateRules,
  FlowStates,
} from './common/index.ts';
import type {
  IEvent,
  IEventItem,
  IEventMark,
  IFlowSaid,
  IEventUsage,
  TEventType,
  TEventStatus,
} from './common/index.ts';
import { EventText } from './text.ts';

/** The events of the log: their ids, their text made safe, and their lines. */
export class EventLog {
  /**
   * A UUIDv7 (36 characters, with dashes) whose time is `now`, so the id time is the `ts` of the event it names. Ids order by time in
   * one process only: a hook is a one-event process, so the board orders by `(ts, id)` and the id breaks ties within one
   * writer.
   */
  static newId(opts: { now?: number }): string {
    return Bun.randomUUIDv7('hex', opts.now ?? Date.now());
  }

  /**
   * The stored form of events: one JSON text each, with the time in one written form so that the order of the text is the order of
   * the moments, and `project` after `id` and `ts`. An event whose time cannot be read is left out.
   */
  static lineOf(opts: { project: string; events: IEvent[] }): string[] {
    return opts.events.flatMap((event) => {
      const time = Date.parse(event.ts);

      if (Number.isNaN(time)) {
        return [];
      }

      const { id, ts: _ts, ...rest } = event;

      return [
        JSON.stringify({ id, ts: new Date(time).toISOString(), project: opts.project, ...rest }),
      ];
    });
  }

  /** An event with its text made safe: one line, secrets redacted, limits applied. */
  static build(opts: {
    type: TEventType;
    summary: string;
    actor: string;
    source: string;
    flowId?: string;
    ref?: string;
    status?: TEventStatus;
    why?: string;
    context?: string;
    next?: string;
    steps?: IEventItem[];
    checks?: IEventItem[];
    apps?: string[];
    due?: string;
    order?: number | null;
    said?: IFlowSaid;
    removed?: string[];
    queue?: string[];
    used?: number;
    model?: string;
    notification?: string;
    usage?: IEventUsage;
    mark?: IEventMark;
    session?: string;
    now?: number;
  }): IEvent {
    const now = opts.now ?? Date.now();
    const ref =
      opts.ref === undefined
        ? ''
        : EventText.oneLine({ text: opts.ref, max: EventConstants.REF_MAX });
    const why =
      opts.why === undefined
        ? ''
        : EventText.oneLine({ text: opts.why, max: EventConstants.SUMMARY_MAX });
    const context =
      opts.context === undefined
        ? ''
        : EventText.oneLine({ text: opts.context, max: EventConstants.CONTEXT_MAX });
    const next =
      opts.next === undefined
        ? ''
        : EventText.oneLine({ text: opts.next, max: EventConstants.SUMMARY_MAX });

    const steps = EventLog.keptItems({ items: opts.steps ?? [] });
    const checks = EventLog.keptItems({ items: opts.checks ?? [] });
    const placed = EventLog.orderOf({ value: opts.order });
    const apps = EventText.items({
      items: (opts.apps ?? []).map((text) => {
        return { text, done: false };
      }),
      max: EventConstants.APP_TEXT_MAX,
      count: EventConstants.APP_COUNT_MAX,
    }).map((app) => {
      return app.text;
    });
    const model =
      opts.model === undefined
        ? ''
        : EventText.oneLine({ text: opts.model, max: EventConstants.MODEL_MAX });

    const used = EventLog.itemNumberOf({ value: opts.used });
    const said = EventLog.saidOf({ value: opts.said });
    const removed = EventLog.textsOf({ value: opts.removed });
    // A line that removed items writes the emptied list: left out, the reader would take the older list back.
    const isEmptied = removed.length > 0;

    return {
      id: EventLog.newId({ now }),
      ts: new Date(now).toISOString(),
      ...(opts.flowId === undefined ? {} : { flowId: opts.flowId }),
      actor: opts.actor,
      type: opts.type,
      summary: EventText.oneLine({ text: opts.summary, max: EventConstants.SUMMARY_MAX }),
      ...(opts.status === undefined ? {} : { status: opts.status }),
      ...(ref === '' ? {} : { ref }),
      ...(why === '' ? {} : { why }),
      ...(context === '' ? {} : { context }),
      ...(next === '' ? {} : { next }),
      ...(steps.length === 0 && !isEmptied ? {} : { steps }),
      ...(checks.length === 0 ? {} : { checks }),
      ...(used === undefined ? {} : { used }),
      ...(apps.length === 0 ? {} : { apps }),
      ...(opts.due !== undefined && EventText.isDay({ value: opts.due }) ? { due: opts.due } : {}),
      ...(opts.order === null ? { order: null } : placed === undefined ? {} : { order: placed }),
      ...(said === undefined ? {} : { said }),
      ...(removed.length === 0 ? {} : { removed }),
      ...(opts.queue === undefined ? {} : { queue: EventLog.queueOf({ value: opts.queue }) }),
      ...(model === '' ? {} : { model }),
      ...(opts.usage === undefined ? {} : { usage: EventLog.usageOf({ value: opts.usage }) }),
      ...(opts.mark === undefined ? {} : { mark: EventLog.markOf({ value: opts.mark }) }),
      ...(opts.notification !== undefined &&
      ClaudeHookEvents.OWNER_NOTIFICATIONS.has(opts.notification)
        ? { notification: opts.notification }
        : {}),
      ...EventLog.sessionOf({ value: opts.session }),
      source: opts.source,
    };
  }

  /** The session of a flow line, as an id the log keeps; nothing for an empty one. */
  private static sessionOf(opts: { value: string | undefined }): { session?: string } {
    const session =
      opts.value === undefined
        ? ''
        : EventText.oneLine({ text: opts.value, max: EventConstants.REF_MAX });

    return session === '' ? {} : { session };
  }

  /** A place in the work order as the log keeps it: a positive whole number; anything else is nothing. */
  static orderOf(opts: { value: unknown }): number | undefined {
    return typeof opts.value === 'number' && Number.isSafeInteger(opts.value) && opts.value > 0
      ? opts.value
      : undefined;
  }

  /** A count as the log keeps it: a whole number of at least 0; anything else is 0. */
  private static countOf(opts: { value: unknown }): number {
    return typeof opts.value === 'number' && Number.isSafeInteger(opts.value) && opts.value > 0
      ? opts.value
      : 0;
  }

  /** The tokens of a `usage` line, cleaned like every text of the log; `undefined` when the value is not one. */
  private static usageOf(opts: { value: unknown }): IEventUsage | undefined {
    const { value } = opts;

    if (!RecordValue.isRecord(value) || typeof value.model !== 'string') {
      return undefined;
    }

    const agent =
      typeof value.agent === 'string'
        ? EventText.oneLine({ text: value.agent, max: EventConstants.MODEL_MAX })
        : '';

    return {
      model: EventText.oneLine({ text: value.model, max: EventConstants.MODEL_MAX }),
      ...(agent === '' ? {} : { agent }),
      input: EventLog.countOf({ value: value.input }),
      output: EventLog.countOf({ value: value.output }),
      cacheRead: EventLog.countOf({ value: value.cacheRead }),
      cacheWrite: EventLog.countOf({ value: value.cacheWrite }),
      ...(typeof value.thinking === 'number'
        ? { thinking: EventLog.countOf({ value: value.thinking }) }
        : {}),
    };
  }

  /** The mark of a `usage` line; `undefined` when the value is not one. */
  private static markOf(opts: { value: unknown }): IEventMark | undefined {
    const { value } = opts;

    if (!RecordValue.isRecord(value) || typeof value.offset !== 'number') {
      return undefined;
    }

    const message =
      typeof value.message === 'string'
        ? EventText.oneLine({ text: value.message, max: EventConstants.REF_MAX })
        : '';

    return {
      offset: EventLog.countOf({ value: value.offset }),
      ...(message === '' ? {} : { message }),
    };
  }

  /**
   * A stated state as the log keeps it; `undefined` when a part is missing or is not one. This is what the board takes for a
   * statement, and retention keeps rows by it (`RetentionKeeps`): a change here changes what is removed.
   */
  static saidOf(opts: { value: unknown }): IFlowSaid | undefined {
    const { value } = opts;

    if (
      !RecordValue.isRecord(value) ||
      !FlowStates.isValid(value.state) ||
      typeof value.by !== 'string' ||
      typeof value.at !== 'string' ||
      !Number.isFinite(Date.parse(value.at))
    ) {
      return undefined;
    }

    // A time out of range may refuse a commit, never open one: such a statement is moved to the moment just before the
    // range, where it holds only if no valid one exists, and one whose state passes a commit is no statement.
    const at = Date.parse(value.at);
    const isInRange = EventLog.isLineTime({ time: at });

    if (!isInRange && FlowStateRules.OF[value.state].passesCommit) {
      return undefined;
    }

    return {
      state: value.state,
      by: EventText.oneLine({ text: value.by, max: EventConstants.ACTOR_MAX }),
      at: new Date(isInRange ? at : -1).toISOString(),
    };
  }

  /**
   * A time a statement or a new line may carry: one that reads, from 1970 to before the year 9999, so that a later one
   * still writes with a 4-digit year.
   */
  static isLineTime(opts: { time: string | number }): boolean {
    const time = typeof opts.time === 'number' ? opts.time : Date.parse(opts.time);

    return time >= 0 && time < Date.UTC(9999, 0, 1);
  }

  /**
   * The time of a line this release writes after another one: now, or 1 ms past that one where its clock was ahead, so
   * the newer line is the later one.
   */
  static timeAfter(opts: { now: number; ts: string | undefined }): number {
    const before = Date.parse(opts.ts ?? '');

    return Number.isNaN(before) ? opts.now : Math.max(opts.now, before + 1);
  }

  /** The texts of the removed items, cleaned like the items they were. */
  private static textsOf(opts: { value: unknown }): string[] {
    return Array.isArray(opts.value)
      ? EventText.items({
          items: opts.value.flatMap((text): IEventItem[] => {
            return typeof text === 'string' ? [{ text, done: false }] : [];
          }),
          max: EventConstants.ITEM_TEXT_MAX,
          count: EventConstants.ITEM_COUNT_MAX,
        }).map((item) => {
          return item.text;
        })
      : [];
  }

  /** The flow ids of a queue as the log keeps them: only well-formed ids, each once. */
  private static queueOf(opts: { value: unknown }): string[] {
    const ids = Array.isArray(opts.value) ? opts.value : [];

    return [
      ...new Set(
        ids.filter((id): id is string => {
          return typeof id === 'string' && EventConstants.FLOW_EXACT.test(id);
        }),
      ),
    ];
  }

  /** The number of a step or check as the log keeps it: a whole number from 1 to the limit; anything else is none. */
  private static itemNumberOf(opts: { value: unknown }): number | undefined {
    const { value } = opts;

    return typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= EventConstants.ITEM_NUMBER_MAX
      ? value
      : undefined;
  }

  /** The items of a list as a reader keeps them: what is not a `{ text, done }` is dropped, the rest cleaned and cut. */
  private static itemsOf(opts: { value: unknown }): IEventItem[] {
    if (!Array.isArray(opts.value)) {
      return [];
    }

    return EventLog.keptItems({
      items: opts.value.flatMap((item): IEventItem[] => {
        if (!RecordValue.isRecord(item) || typeof item.text !== 'string') {
          return [];
        }

        const n = EventLog.itemNumberOf({ value: item.n });

        return [{ text: item.text, done: item.done === true, ...(n === undefined ? {} : { n }) }];
      }),
    });
  }

  /** The items as a line holds them: each text cleaned and cut like every text of the log, with its number. */
  private static keptItems(opts: { items: IEventItem[] }): IEventItem[] {
    return opts.items
      .flatMap(({ n, ...item }) => {
        return EventText.items({ items: [item], max: EventConstants.ITEM_TEXT_MAX, count: 1 }).map(
          (kept) => {
            return n === undefined ? kept : { ...kept, n };
          },
        );
      })
      .slice(0, EventConstants.ITEM_COUNT_MAX);
  }

  private static appsOf(opts: { value: unknown }): string[] {
    return Array.isArray(opts.value)
      ? EventText.items({
          items: opts.value.flatMap((app): IEventItem[] => {
            return typeof app === 'string' ? [{ text: app, done: false }] : [];
          }),
          max: EventConstants.APP_TEXT_MAX,
          count: EventConstants.APP_COUNT_MAX,
        }).map((app) => {
          return app.text;
        })
      : [];
  }

  /** One line as an event, or `undefined` when it is not the shape this writes. */
  static parse(opts: { line: string }): IEvent | undefined {
    const value = JSONValue.parse({ text: opts.line });

    if (value === undefined) {
      return undefined;
    }

    if (!RecordValue.isRecord(value)) {
      return undefined;
    }

    const {
      id,
      ts,
      project,
      flowId,
      actor,
      type,
      summary,
      status,
      ref,
      why,
      context,
      next,
      steps,
      checks,
      apps,
      due,
      order,
      model,
      usage,
      mark,
      notification,
      session,
      source,
      said,
      removed,
      queue,
      used,
    } = value;

    if (
      typeof id !== 'string' ||
      typeof ts !== 'string' ||
      !Number.isFinite(Date.parse(ts)) ||
      typeof actor !== 'string' ||
      typeof type !== 'string' ||
      !EventTypes.isValid(type) ||
      typeof summary !== 'string' ||
      typeof source !== 'string' ||
      (project !== undefined && typeof project !== 'string') ||
      (flowId !== undefined && typeof flowId !== 'string') ||
      (status !== undefined && (typeof status !== 'string' || !EventStatuses.isValid(status))) ||
      (ref !== undefined && typeof ref !== 'string') ||
      (why !== undefined && typeof why !== 'string') ||
      (context !== undefined && typeof context !== 'string') ||
      (next !== undefined && typeof next !== 'string') ||
      (model !== undefined && typeof model !== 'string') ||
      (notification !== undefined && typeof notification !== 'string') ||
      (session !== undefined && typeof session !== 'string')
    ) {
      return undefined;
    }

    // A reader prints these: whatever a writer put there, no control character reaches a terminal.
    const clean = (field: string): string => {
      return EventText.stripControl({ text: field });
    };

    // The free text is cleaned the way `build` cleans it: one line, secrets redacted, the same length cap. A line written by
    // hand, or by an older version, cannot put a huge string or a token on a page.
    const text = (field: string, max: number): string => {
      return EventText.oneLine({ text: field, max });
    };

    const keptSteps = EventLog.itemsOf({ value: steps });
    const keptChecks = EventLog.itemsOf({ value: checks });
    const keptApps = EventLog.appsOf({ value: apps });
    const kept = EventLog.orderOf({ value: order });
    const keptUsage = EventLog.usageOf({ value: usage });
    const keptMark = EventLog.markOf({ value: mark });
    const keptSaid = EventLog.saidOf({ value: said });
    const keptRemoved = EventLog.textsOf({ value: removed });
    const keptUsed = EventLog.itemNumberOf({ value: used });

    return {
      id: clean(id),
      ts: clean(ts),
      ...(project === undefined ? {} : { project: clean(project) }),
      ...(flowId === undefined ? {} : { flowId: clean(flowId) }),
      actor: clean(actor),
      type,
      summary: text(summary, EventConstants.SUMMARY_MAX),
      ...(status === undefined ? {} : { status }),
      ...(ref === undefined ? {} : { ref: text(ref, EventConstants.REF_MAX) }),
      ...(why === undefined ? {} : { why: text(why, EventConstants.SUMMARY_MAX) }),
      ...(context === undefined ? {} : { context: text(context, EventConstants.CONTEXT_MAX) }),
      ...(next === undefined ? {} : { next: text(next, EventConstants.SUMMARY_MAX) }),
      ...(keptSteps.length === 0 && keptRemoved.length === 0 ? {} : { steps: keptSteps }),
      ...(keptChecks.length === 0 ? {} : { checks: keptChecks }),
      ...(keptUsed === undefined ? {} : { used: keptUsed }),
      ...(keptApps.length === 0 ? {} : { apps: keptApps }),
      // A due day that is no day is dropped, and only it: the line is still a line.
      ...(typeof due === 'string' && EventText.isDay({ value: due }) ? { due } : {}),
      // An order that is not a positive whole number is dropped, and only it.
      ...(order === null ? { order: null } : kept === undefined ? {} : { order: kept }),
      ...(keptSaid === undefined ? {} : { said: keptSaid }),
      ...(keptRemoved.length === 0 ? {} : { removed: keptRemoved }),
      ...(type === EventTypes.QUEUE ? { queue: EventLog.queueOf({ value: queue }) } : {}),
      ...(model === undefined ? {} : { model: text(model, EventConstants.MODEL_MAX) }),
      ...(keptUsage === undefined ? {} : { usage: keptUsage }),
      ...(keptMark === undefined ? {} : { mark: keptMark }),
      // A value that is not one of the types the hook knows is dropped: it is a short enum, not free text.
      ...(notification === undefined || !ClaudeHookEvents.OWNER_NOTIFICATIONS.has(notification)
        ? {}
        : { notification }),
      ...(session === undefined ? {} : EventLog.sessionOf({ value: session })),
      source: clean(source),
    };
  }
}
