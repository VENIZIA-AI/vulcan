/**
 * Board hook (UserPromptSubmit and SessionStart, a compaction included): adds one line to what the agent sees - the
 * state and current step of the session's flow with the exact `vulcan flow set` command, or the commands that start a
 * flow (src/events/prompt-context.ts). Only with `board.events.hooks.use` on (the manifest's `events.log`), and it never reads the prompt.
 *
 * It fails OPEN: input it cannot read, a missing module or any error passes with a note on stderr.
 * `VULCAN_GUARDS=off` switches it off.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

if (process.env.VULCAN_GUARDS === 'off') {
  process.exit(0);
}

try {
  const { PromptContext } = await import('../../src/events/prompt-context.ts');
  const { FlowState } = await import('../../src/events/flow-state.ts');
  const stdin = await Bun.stdin.text();
  const input = JSON.parse(stdin);
  const block = PromptContext.build({
    root: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    input,
    env: process.env,
    isOver: FlowState.isClosed,
  });

  if (block !== undefined) {
    process.stdout.write(`${JSON.stringify(block)}\n`);
  }
} catch (error) {
  console.error(
    `vulcan: the board context hook failed (${error instanceof Error ? error.message : String(error)}) - the turn starts without it`,
  );
}
