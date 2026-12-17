/**
 * Rules hook (PreToolUse of Write, Edit, MultiEdit and NotebookEdit): the first edit of a kind of file in a session gets one line that names the
 * rules lookup to run (src/hooks/rules-before-edit.ts). It returns context only, never a permission decision.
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
  const { RulesBeforeEdit } = await import('../../src/hooks/rules-before-edit.ts');
  const { EventSettings } = await import('../../src/events/settings.ts');
  const stdin = await Bun.stdin.text();
  const input = JSON.parse(stdin);
  const root = EventSettings.hookRootOf({
    input,
    fallback: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  });
  const answer = RulesBeforeEdit.decide({ root, input, env: process.env });

  if (answer !== undefined) {
    process.stdout.write(`${JSON.stringify(answer)}\n`);
  }
} catch (error) {
  console.error(
    `vulcan: the rules hook failed (${error instanceof Error ? error.message : String(error)}) - the call passes`,
  );
}
