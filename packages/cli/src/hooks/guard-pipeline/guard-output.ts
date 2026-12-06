import { GuardDecisions } from '../common/index.ts';
import { HookDecision } from '../decision.ts';
import { GuardAgents } from './common/index.ts';
import type { IGuardOutcome } from './common/index.ts';

const CODEX_CONFIRM = '(Codex cannot ask about a tool call: a human must confirm this)';

export class GuardOutput {
  /** What the agent reads on stdout for `outcome`; `undefined` prints nothing (an allow, for every agent but Antigravity). */
  static render(opts: { agent: string; outcome: IGuardOutcome | undefined }): string | undefined {
    const { outcome } = opts;

    if (opts.agent === GuardAgents.ANTIGRAVITY) {
      return JSON.stringify(
        outcome === undefined
          ? { decision: 'allow' }
          : { decision: outcome.decision, reason: outcome.reason },
      );
    }

    if (outcome === undefined) {
      return undefined;
    }

    if (opts.agent === GuardAgents.CODEX) {
      // Only the nested shape: Codex was sent no top-level fields before, and a host that rejects unknown keys would fail open.
      return JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: GuardDecisions.DENY,
          permissionDecisionReason:
            outcome.decision === GuardDecisions.ASK
              ? `${outcome.reason}\n${CODEX_CONFIRM}`
              : outcome.reason,
        },
      });
    }

    return JSON.stringify(
      HookDecision.buildTool({ decision: outcome.decision, reason: [outcome.reason] }),
    );
  }
}
