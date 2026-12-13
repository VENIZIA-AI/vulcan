import type { Database } from 'bun:sqlite';
import { ShipDeadReasons } from '../transports/constants.ts';
import type { TShipDeadReason } from '../transports/types.ts';
import { AliasStore } from './alias-store.ts';
import { EventConstants, EventTypes } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowAliases } from './flow-aliases.ts';

/** What a database that takes lines of others checks of an alias line: a parent project and an ingest server ask the same. */
export class AliasChecks {
  /**
   * Why a received alias line is not taken: it would make the ids go round, or it renumbers a numbered flow of a project this
   * database numbers itself. A temporary id is the sender's alone, so its alias is taken. Any other line passes.
   */
  static refusalOf(opts: { db: Database; event: IEvent }): TShipDeadReason | undefined {
    const { type, flowId, ref, project } = opts.event;

    if (type !== EventTypes.ALIAS) {
      return undefined;
    }

    if (flowId === undefined || ref === undefined || project === undefined) {
      return ShipDeadReasons.BAD_EVENT;
    }

    const isOwn = opts.db.query('SELECT 1 FROM project WHERE key = ?').get(project) !== null;

    if (isOwn && EventConstants.FLOW_NUMBERED.test(flowId)) {
      return ShipDeadReasons.SCOPE;
    }

    const known = AliasStore.lines({ db: opts.db, project });

    return FlowAliases.closesCycle({ events: known, from: flowId, to: ref })
      ? ShipDeadReasons.BAD_EVENT
      : undefined;
  }
}
