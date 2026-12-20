import { GuardDecisions, HookConstants } from '../common/index.ts';
import type { IGuardPolicy } from '../project-guards.ts';
import { GuardTools } from './common/index.ts';
import type { IGuardOutcome, TGuardCall } from './common/index.ts';

/** What the guards say about a tool they cannot read: Antigravity's `run_workflow` (V-W00-001), and a tool they have never seen. */
export class ToolVerdict {
  /** `undefined` is allow. */
  static of(opts: {
    call: TGuardCall;
    policy: IGuardPolicy;
    env?: Record<string, string | undefined>;
  }): IGuardOutcome | undefined {
    const { call, policy } = opts;
    const env = opts.env ?? {};
    const isEnvHeld =
      env[HookConstants.ENV_ASKS] === GuardDecisions.DENY ||
      env[HookConstants.ENV_OUTSIDE] === GuardDecisions.DENY;
    const isHeld = policy.asks === GuardDecisions.DENY;

    if (call.tool === GuardTools.WORKFLOW) {
      return policy.runWorkflow
        ? undefined
        : {
            decision: GuardDecisions.DENY,
            reason: isEnvHeld
              ? 'V-W00-001: run_workflow runs Python the guards cannot read, so it is denied. The launch environment holds every ask as a deny, so the owner cannot allow it for this session.'
              : 'V-W00-001: run_workflow runs Python the guards cannot read, so it is denied. Hand this to the owner: it is allowed only with guard.antigravity.runWorkflow: { use: true }.',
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
