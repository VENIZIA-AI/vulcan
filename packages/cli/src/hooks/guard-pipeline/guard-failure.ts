import { GuardDecisions, HookConstants } from '../common/index.ts';
import { GuardTools } from './common/index.ts';
import type { IGuardOutcome, TGuardCall } from './common/index.ts';
import { GuardRepair } from './guard-repair.ts';

/** What a call is when a guard started and did not finish (tier 2 of the failure rule): the call was not checked. */
export class GuardFailure {
  /**
   * `undefined` is allow: a tool no guard covers, or a repair line (`bun install`, `vulcan project sync`), which passes whichever guard threw so a
   * bug in one guard can never lock a session out of mending the install. A shell call is denied, because the writes guard (V-W01-001, V-W01-002) may not
   * have run. A write or an edit, and a call that could not be read (`call` undefined), ask, and are denied where every ask is held.
   */
  static decide(opts: {
    call: TGuardCall | undefined;
    isHeld: boolean;
    /** The project: with it, `bun install --cwd .agents/guard` is a repair line where the guard runs from that folder. */
    root?: string | undefined;
    /** Which of the three ways held the asks (`policy.asksNote`); the plain `guard.asks: deny` note when not given. */
    note?: string | undefined;
    why: string;
  }): IGuardOutcome | undefined {
    const { call } = opts;

    if (call?.tool === GuardTools.BASH) {
      return GuardRepair.isRepair({ command: call.command, root: opts.root, cwd: call.cwd })
        ? undefined
        : {
            decision: GuardDecisions.DENY,
            reason: `A VULCAN guard failed (${opts.why}), so this command was not checked, and a shell call is denied until the guards run. Nothing was run: run bun install to repair the install, or hand this to the owner (V-W00-001).`,
          };
    }

    if (
      call !== undefined &&
      !GuardTools.FILE.has(call.tool) &&
      !GuardTools.OPAQUE.has(call.tool)
    ) {
      return undefined;
    }

    const reason = `A VULCAN guard failed (${opts.why}), so this call was not checked. Confirm only if the owner asked for exactly this; run bun install to repair the install.`;

    return opts.isHeld
      ? {
          decision: GuardDecisions.DENY,
          reason: `${reason}\n\n${opts.note ?? HookConstants.HELD_ASK}`,
        }
      : { decision: GuardDecisions.ASK, reason };
  }
}
