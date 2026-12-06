/** What an agent's event is to the events hooks: the Claude-shaped record (or none when there is nothing to log), who wrote it and where its project is. */
export interface IEventInput {
  /** The record `EventHook` and `PromptContext` read; `undefined` for an event or a tool that is not logged. */
  input: Record<string, unknown> | undefined;
  /** `VULCAN_ACTOR` for this call, when the agent's own session id is not the actor. */
  actor?: string;
  /** The project, when the agent names it (every agent but Claude Code, which sets `CLAUDE_PROJECT_DIR`). */
  root?: string;
}
