/**
 * Rules hook (PreToolUse of Write, Edit, MultiEdit and NotebookEdit): the first edit of a kind of file in a session gets one line that names the
 * rules lookup to run (src/hooks/rules-before-edit.ts). It returns context only, never a permission decision.
 *
 * `rules-before-edit.ts omp` reads omp's record (src/events/event-input.ts) and prints the same answer; the extension reads its `additionalContext`.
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
  const [{ RulesBeforeEdit }, { EventSettings }, { EventInput }, stdin] = await Promise.all([
    import('../../src/hooks/rules-before-edit.ts'),
    import('../../src/events/settings.ts'),
    import('../../src/events/event-input.ts'),
    Bun.stdin.text(),
  ]);
  const agent = process.argv[2] ?? EventInput.CLAUDE;

  if (!EventInput.AGENTS.includes(agent)) {
    throw new TypeError(`unknown agent '${agent}'`);
  }

  // Claude Code's payload is the record itself; another agent's is mapped onto it.
  const parsed = EventInput.parse({ agent, text: stdin, hookCwd: process.cwd() });

  if (parsed === undefined) {
    throw new SyntaxError('unreadable input');
  }

  const { input } = parsed;
  const root = EventSettings.hookRootOf({
    input,
    fallback: parsed.root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  });
  // Who wrote the line is the adapter's session, as the event hook does: another agent's own, not one inherited from the shell that started it.
  const env: Record<string, string | undefined> = { ...process.env };

  if (parsed.actor !== undefined) {
    env.VULCAN_ACTOR = parsed.actor;
  }

  const answer = RulesBeforeEdit.decide({
    root,
    input,
    env,
    ...(parsed.source === undefined ? {} : { source: parsed.source }),
  });

  if (answer !== undefined) {
    process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
} catch (error) {
  console.error(
    `vulcan: the rules hook failed (${error instanceof Error ? error.message : String(error)}) - the call passes`,
  );
}
