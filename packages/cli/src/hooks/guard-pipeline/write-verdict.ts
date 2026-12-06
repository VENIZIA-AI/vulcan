import { WriteGuard } from '../guard-writes.ts';
import { GuardDecisions } from '../common/index.ts';
import type { IHookCommand } from '../common/index.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import type { IGuardOutcome } from './common/index.ts';

/** What the guard of V-W-02 and V-W-03 says about one command; it asks, and denies where every ask is held. */
export class WriteVerdict {
  /** `undefined` is allow. A call whose input could not be read (`call` undefined) asks, because nothing was checked. */
  static of(opts: {
    call: IHookCommand | undefined;
    policy: IGuardPolicy;
  }): IGuardOutcome | undefined {
    const { call, policy } = opts;
    const hits = call
      ? WriteGuard.inspectCommand({ command: call.command, extra: policy.commands })
      : [
          {
            rule: 'V-W-02',
            message: 'the hook input could not be read, so the command was not checked',
          },
        ];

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
