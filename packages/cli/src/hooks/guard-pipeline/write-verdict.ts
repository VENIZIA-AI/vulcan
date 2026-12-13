import { WriteGuard } from '../guard-writes.ts';
import { GuardDecisions } from '../common/index.ts';
import type { IHookCommand } from '../common/index.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import type { IGuardOutcome } from './common/index.ts';

/** What the guard of V-W-02 and V-W-03 says about one command; it asks, and denies where every ask is held. */
export class WriteVerdict {
  /** `undefined` is allow. */
  static of(opts: { call: IHookCommand; policy: IGuardPolicy }): IGuardOutcome | undefined {
    const { call, policy } = opts;
    const hits = WriteGuard.inspectCommand({ command: call.command, extra: policy.commands });

    if (hits.length === 0) {
      return undefined;
    }

    const { hookSpecificOutput } = WriteGuard.buildDecision({
      hits,
      asks: policy.asks,
      asksNote: policy.asksNote,
    });

    return {
      decision:
        hookSpecificOutput.permissionDecision === GuardDecisions.DENY
          ? GuardDecisions.DENY
          : GuardDecisions.ASK,
      reason: hookSpecificOutput.permissionDecisionReason,
    };
  }
}
