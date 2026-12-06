import { RecordValue } from '../../common/record.ts';
import { AntigravityEvent } from './antigravity.ts';
import type { IEventInput } from './types.ts';

export type { IEventInput } from './types.ts';

/** The agents the events hooks read: Claude Code's payload is the record itself; Antigravity's is mapped onto it. */
export class EventInput {
  static readonly CLAUDE = 'claude';
  static readonly ANTIGRAVITY = 'antigravity';
  static readonly AGENTS = [EventInput.CLAUDE, EventInput.ANTIGRAVITY];

  /**
   * `agent`'s event, or `undefined` when `text` is not an object of JSON. `hookCwd` is the folder the hook runs from. A payload that
   * is JSON and holds nothing to log gives an input of `undefined`.
   */
  static parse(opts: { agent: string; text: string; hookCwd: string }): IEventInput | undefined {
    let payload: unknown;

    try {
      payload = JSON.parse(opts.text);
      // eslint-disable-next-line @venizia/no-silent-catch -- a payload that is not JSON is unreadable input: the hook says so and passes
    } catch {
      return undefined;
    }

    if (!RecordValue.isRecord(payload)) {
      return undefined;
    }

    return opts.agent === EventInput.ANTIGRAVITY
      ? AntigravityEvent.parse({ payload, hookCwd: opts.hookCwd })
      : { input: payload };
  }

  /** What `board-context` prints for `block` (Claude's shape) on this agent: Claude Code reads the JSON, Antigravity takes the text. */
  static render(opts: {
    agent: string;
    block: { hookSpecificOutput: { additionalContext: string } };
  }): string {
    return opts.agent === EventInput.ANTIGRAVITY
      ? opts.block.hookSpecificOutput.additionalContext
      : JSON.stringify(opts.block);
  }
}
