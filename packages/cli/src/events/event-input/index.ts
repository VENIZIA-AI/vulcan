import { Fallback } from '../../common/fallback.ts';
import { RecordValue } from '../../common/record.ts';
import { GuardAgents } from '../../hooks/guard-pipeline/common/constants.ts';
import { AntigravityEvent } from './antigravity.ts';
import type { IEventInput } from './types.ts';

export type { IEventInput } from './types.ts';

/** The agents the events hooks read: Claude Code's payload is the record itself; Antigravity's is mapped onto it. */
export class EventInput {
  static readonly CLAUDE = GuardAgents.CLAUDE;
  static readonly ANTIGRAVITY = GuardAgents.ANTIGRAVITY;
  static readonly AGENTS: readonly string[] = [GuardAgents.CLAUDE, GuardAgents.ANTIGRAVITY];

  /**
   * `agent`'s event, or `undefined` when `text` is not an object of JSON. `hookCwd` is the folder the hook runs from. A payload that
   * is JSON and holds nothing to log gives an input of `undefined`.
   */
  static parse(opts: { agent: string; text: string; hookCwd: string }): IEventInput | undefined {
    // Text that is not JSON is unreadable input: the hook says so and passes.
    const payload: unknown = Fallback.of({ read: () => JSON.parse(opts.text), orElse: undefined });

    if (!RecordValue.isRecord(payload)) {
      return undefined;
    }

    return opts.agent === EventInput.ANTIGRAVITY
      ? AntigravityEvent.parse({ payload, hookCwd: opts.hookCwd })
      : { input: payload };
  }

  /** What `board-context` prints for `block` (Claude's shape) on this agent: Claude Code reads the block as it is; Antigravity reads a JSON object whose `injectSteps` add a system message to the session (agy's own hooks documentation: plain text is dropped). */
  static render(opts: {
    agent: string;
    block: { hookSpecificOutput: { additionalContext: string } };
  }): string {
    return opts.agent === EventInput.ANTIGRAVITY
      ? JSON.stringify({
          injectSteps: [
            { systemMessage: { systemMessage: opts.block.hookSpecificOutput.additionalContext } },
          ],
        })
      : JSON.stringify(opts.block);
  }
}
