/**
 * PreToolUse hook on Bash: catches the writes V-W-02 and V-W-03 reserve for a human, matching each command
 * the shell parser finds against the command table (src/hooks/write-command-rows.ts). It asks rather than denies
 * (src/hooks/common/constants.ts).
 * The project's own deploy and migrate commands (`guard.writes.commands`) are read from the manifest and
 * checked beside the fixed list, inside compound commands too.
 *
 * It fails closed: Claude Code blocks a PreToolUse call only on exit 2, so a hook that throws - a
 * partial install, say, where its own modules are missing - would let every command through. The
 * modules load inside the try for that reason.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

try {
  const { HookDecision } = await import('../../src/hooks/decision.ts');
  const { WriteVerdict } = await import('../../src/hooks/guard-pipeline/write-verdict.ts');
  const { WriteGuard } = await import('../../src/hooks/guard-writes.ts');
  const { ProjectGuards } = await import('../../src/hooks/project-guards.ts');
  const stdin = await Bun.stdin.text();
  const hookCommand = WriteGuard.parseHookCommand({ text: stdin });
  const cwd = hookCommand?.cwd ?? process.cwd();
  const root = process.env.CLAUDE_PROJECT_DIR ?? cwd;
  const outcome = WriteVerdict.of({
    call: hookCommand,
    policy: ProjectGuards.readPolicy({ root }),
  });

  if (outcome) {
    console.log(
      JSON.stringify(
        HookDecision.buildTool({ decision: outcome.decision, reason: [outcome.reason] }),
      ),
    );
  }
} catch (error) {
  console.error(
    `vulcan: the guard-writes hook failed (${error instanceof Error ? error.message : String(error)}) - blocked; run bun install`,
  );
  process.exit(2);
}
