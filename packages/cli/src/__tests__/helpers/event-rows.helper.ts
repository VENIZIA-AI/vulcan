import { EventLog } from '../../events/log.ts';
import { EventStore } from '../../events/store.ts';
import type { IEvent, TEventType } from '../../events/common/index.ts';

const DAY = 24 * 60 * 60 * 1000;

/** Rows in the vulz.db of a test project, for the tests of retention and clean. */
export class EventRows {
  /** A commit event `ago` days before `now`, its summary `ago-<ago>`. */
  static aged(opts: { ago: number; now: number; type?: TEventType; flowId?: string }): IEvent {
    return EventLog.build({
      type: opts.type ?? 'commit',
      summary: `ago-${opts.ago}`,
      actor: 'a-1',
      source: 'cli',
      ...(opts.flowId === undefined ? {} : { flowId: opts.flowId }),
      ...(opts.type === 'queue' ? { queue: ['F-1'] } : {}),
      now: opts.now - opts.ago * DAY,
    });
  }

  /** Appends one commit row per entry of `agos`, each that many days before `now`. */
  static seed(opts: { root: string; agos: number[]; now: number }): void {
    EventRows.append({
      root: opts.root,
      events: opts.agos.map((ago) => EventRows.aged({ ago, now: opts.now })),
    });
  }

  static append(opts: { root: string; events: IEvent[] }): void {
    using store = EventStore.open({ root: opts.root });

    store.append({ project: 'ACME', events: opts.events });
  }

  /** The summaries of the rows that are left, oldest first. */
  static left(opts: { root: string }): string[] {
    return EventStore.readAll({ root: opts.root }).events.map((event) => event.summary);
  }
}
