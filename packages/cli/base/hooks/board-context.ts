/**
 * Board hook (UserPromptSubmit and SessionStart, a compaction included; `board-context.ts <agent>`, Claude Code when none is given, Antigravity's SessionStart only): adds one line to what the agent sees - the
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
  const { EventInput } = await import('../../src/events/event-input.ts');
  const { EventSettings } = await import('../../src/events/settings.ts');
  const agent = process.argv[2] ?? EventInput.CLAUDE;

  if (!EventInput.AGENTS.includes(agent)) {
    throw new TypeError(`unknown agent '${agent}'`);
  }

  const stdin = await Bun.stdin.text();
  const parsed = EventInput.parse({ agent, text: stdin, hookCwd: process.cwd() });

  if (parsed === undefined) {
    throw new SyntaxError('unreadable input');
  }

  // As in event.ts: another agent's project is its own, and its session names the actor.
  const env: Record<string, string | undefined> = { ...process.env };

  if (agent !== EventInput.CLAUDE) {
    delete env.CLAUDE_PROJECT_DIR;
  }

  // The adapter's actor overrides one inherited from the shell that started the agent, or a parent and its children would be written as one.
  if (parsed.actor !== undefined) {
    env.VULCAN_ACTOR = parsed.actor;
  }

  const block = PromptContext.build({
    root: EventSettings.hookRootOf({
      input: parsed.input,
      fallback: parsed.root ?? env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    }),
    input: parsed.input,
    env,
    isOver: FlowState.isClosed,
  });

  if (block !== undefined) {
    process.stdout.write(`${EventInput.render({ agent, block })}\n`);
  }
} catch (error) {
  console.error(
    `vulcan: the board context hook failed (${error instanceof Error ? error.message : String(error)}) - the turn starts without it`,
  );
}
