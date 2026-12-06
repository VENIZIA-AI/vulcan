import { GuardDecisions, HookConstants } from '../common/index.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import { GuardTools } from './common/index.ts';
import type { IGuardOutcome, TGuardCall } from './common/index.ts';

/** What the guards say about a tool they cannot read: Antigravity's `run_workflow` (V-W-06), and a tool they have never seen. */
export class ToolVerdict {
  /** `undefined` is allow. */
  static of(opts: { call: TGuardCall; policy: IGuardPolicy }): IGuardOutcome | undefined {
    const { call, policy } = opts;
    const isHeld = policy.asks === GuardDecisions.DENY;

    if (call.tool === GuardTools.WORKFLOW) {
      return policy.runWorkflow
        ? undefined
        : {
            decision: GuardDecisions.DENY,
            reason:
              'V-W-06: run_workflow runs Python the guards cannot read, so it is denied. Python through the shell is not read either. The owner allows it with guard.antigravity.runWorkflow: { use: true } in .configs/vulcan.config.*, then runs vulcan project sync.',
          };
    }

    if (call.tool !== GuardTools.UNKNOWN) {
      return undefined;
    }

    const reason = `The VULCAN guards do not know the tool ${call.toolName ?? 'this call names'}, so this call was not checked. Confirm only if the owner asked for exactly this.`;

    return isHeld
      ? {
          decision: GuardDecisions.DENY,
          reason: `${reason}\n\n${policy.asksNote ?? HookConstants.HELD_ASK}`,
        }
      : { decision: GuardDecisions.ASK, reason };
  }
}
