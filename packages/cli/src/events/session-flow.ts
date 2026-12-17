import { RecordValue } from '../common/record.ts';
import { EventConstants } from './common/index.ts';
import type { IEvent, TIsOver } from './common/index.ts';
import { EventActor } from './actor.ts';
import { FlowSteps } from './flow-steps.ts';
import { EventStore } from './store.ts';
import { EventSettings } from './settings.ts';

/** What a hook knows of its session: who it is, the log it reads, and the flow it works on. */
export interface ISessionFlow {
  actor: string;
  /** The session id of the hook input; absent when it has none. */
  session: string | undefined;
  key: string | undefined;
  /** The log of the last `MIRROR_DAYS`. */
  known: IEvent[];
  /** The flow being worked on, with its newest `flow` line; absent when there is none or it is over. */
  flow: { id: string; last: IEvent } | undefined;
  /** The flow this session wrote last, over or not. */
  own: string | undefined;
}

/**
 * The flow of a hook's session, resolved once for every hook that reads it (the Stop reminder and the prompt line): the
 * branch's flow, else the one the session (its id, never its name) last opened or updated, and not over. `undefined`
 * with `events.log` off or an unknown actor; it never throws on what a hook input holds.
 */
export class SessionFlow {
  static of(opts: {
    root: string;
    input: unknown;
    env: Record<string, string | undefined>;
    isOver: TIsOver;
    now?: number;
  }): ISessionFlow | undefined {
    const { input } = opts;

    const settings = EventSettings.read({ root: opts.root });

    if (!RecordValue.isRecord(input) || !settings.log) {
      return undefined;
    }

    const session = typeof input.session_id === 'string' ? input.session_id : undefined;
    const actor = EventActor.resolve({ sessionId: session, env: opts.env });

    if (actor === EventConstants.UNKNOWN_ACTOR) {
      return undefined;
    }

    const key = EventSettings.keyOf({ root: opts.root });
    const known = EventStore.readAll({
      root: opts.root,
      since: (opts.now ?? Date.now()) - EventConstants.MIRROR_DAYS * EventConstants.DAY_MS,
    }).events;
    const cwd = typeof input.cwd === 'string' && input.cwd !== '' ? input.cwd : opts.root;

    const isOver = (id: string): boolean => {
      return opts.isOver({ events: known, flowId: id, key });
    };

    const found = FlowSteps.flowOf({ events: known, cwd, session, isOver });
    const own = FlowSteps.lastOpenedBy({
      events: known,
      session,
      isOver: () => {
        return false;
      },
    });
    const last =
      found === undefined ? undefined : FlowSteps.lastLine({ events: known, flowId: found, key });

    // An id goes into a command the agent may run: only a well-formed flow id is ever named.
    const named = (id: string | undefined): string | undefined => {
      return id !== undefined && EventConstants.FLOW_EXACT.test(id) ? id : undefined;
    };

    const id = named(found);

    return {
      actor,
      session,
      key,
      known,
      flow: id === undefined || last === undefined || isOver(id) ? undefined : { id, last },
      own: named(own),
    };
  }
}
