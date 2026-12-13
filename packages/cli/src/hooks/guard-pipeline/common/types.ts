import type { IManifestHookInput, TGuardDecision } from '../../common/index.ts';

/** What the guards answer for one tool call that is not allowed: ask, or deny, and why. An allowed call has no outcome. */
export interface IGuardOutcome {
  decision: TGuardDecision;
  reason: string;
}

/** One tool call as the guards read it (the Claude names), with the session it belongs to when the agent sends one. */
export type TGuardCall = IManifestHookInput;

/**
 * What an agent's event says: the calls to check (none for a tool no guard covers), or that it could not be read, with why.
 * `cwd` is where the agent says the call runs, when it says; `root` is where it says the project is (a workspace), when it says, and
 * wins over `cwd` for finding the project: the folder a call runs in is the model's to choose.
 */
export type TGuardInput =
  | { isReadable: true; calls: TGuardCall[]; cwd: string | undefined; root?: string }
  | { isReadable: false; why: string };
