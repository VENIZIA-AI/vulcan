import type { TGuardDecision } from '../../common/index.ts';

/** What the guards answer for one tool call that is not allowed: ask, or deny, and why. An allowed call has no outcome. */
export interface IGuardOutcome {
  decision: TGuardDecision;
  reason: string;
}
