/**
 * Board hook (Stop): records the tokens of the turn (src/events/usage.ts), then reminds the session once when it edited
 * files long after it last said where its work is (src/events/stop.ts). Only with `board.events.hooks.use` on (the manifest's `events.log`).
 *
 * It fails OPEN: input it cannot read, a missing module or any error passes with a note on stderr, and the turn ends.
 * `VULCAN_GUARDS=off` switches it off.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

if (process.env.VULCAN_GUARDS === 'off') {
  process.exit(0);
}

try {
  const { BoardStop } = await import('../../src/events/stop.ts');
  const { FlowState } = await import('../../src/events/flow-state.ts');
  const { UsageMeter } = await import('../../src/events/usage.ts');
  const stdin = await Bun.stdin.text();
  const input = JSON.parse(stdin);
  const { EventSettings } = await import('../../src/events/settings.ts');
  // The project of the payload `cwd` through `rootOf`, as the CLI finds it, else the one Claude Code named.
  const root = EventSettings.hookRootOf({
    input,
    fallback: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  });

  // The tokens of the turn go to the log first, whatever the board says next. A meter that fails never holds the turn.
  try {
    if (typeof input === 'object' && input !== null) {
      UsageMeter.recordSession({ root, input, env: process.env });
    }
  } catch (error) {
    console.error(
      `vulcan: the token meter failed (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const decision = BoardStop.decide({
    root,
    input,
    env: process.env,
    isOver: FlowState.isClosed,
  });

  if (decision !== undefined) {
    process.stdout.write(`${JSON.stringify(decision)}\n`);
  }
} catch (error) {
  const reason =
    error instanceof SyntaxError
      ? 'unreadable input'
      : error instanceof Error
        ? error.message
        : String(error);

  console.error(`vulcan: the board stop hook failed (${reason}) - the turn ends`);
}
