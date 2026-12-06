/**
 * PreToolUse hook on Bash and file writes: asks when a file, worktree, clone or temp file would be
 * created outside the project (V-B-08). Stores a package manager, runtime or the agent tool manage
 * themselves are allowed - a default list, extended by `guard.toolOwnedPaths` in the project config.
 * `TMPDIR` or `mktemp` pointed at the system temp directory is not allowed.
 * A write outside the project asks by default; `guard.outside: 'deny'` in the project config refuses instead, for agents
 * where an ask can be approved unseen. A write into the agent tool scratchpad is always denied. A part of the call it
 * cannot read (a program or a target named by a variable it cannot resolve, a line it cannot follow to its end) is always
 * DENIED, never asked: the agent can write the call again with a literal path, so a person is not stopped for it, and the
 * reason says how. Literal assignments of the same line (`S=dir; ... > $S/a`, `export X=dir`, `for i in 1 2`) are
 * resolved first, so the usual safe forms are read.
 *
 * A write to a file the guards read their policy from (the manifest, the config, `.claude/settings*.json` and the installed
 * package) is always DENIED: an agent that can write one can switch a guard off, and the owner changes them by hand or through
 * `vulcan project sync`. A missing package, `bun` or hook file is the settings wrapper's to answer: it blocks, bar `bun install` and
 * `vulcan project sync`.
 *
 * It guards against drift, not against an attacker. A hook input it cannot read ASKS, because nothing was checked and the agent
 * cannot repair that. A guard that started and then failed - a crash or a timeout, here an internal error or an unloadable
 * module - ASKS instead of passing the call unchecked. Where the project (`guard.asks: 'deny'`) or the launch environment
 * (`VULCAN_GUARD_ASKS=deny`) holds every ask, each is a deny; a manifest that exists and cannot be read holds them too. `VULCAN_GUARDS=off` switches it off,
 * read before anything is imported. It reads what the project set (`guard.outside`, `guard.toolOwnedPaths`)
 * from the manifest `vulcan project sync` wrote, never from the config: a config a newer release wrote, which this
 * VULCAN cannot parse, then changes nothing here.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

if (process.env.VULCAN_GUARDS === 'off') {
  process.exit(0);
}

const text = await Bun.stdin.text();

try {
  const { GuardDecisions } = await import('../../src/hooks/common/index.ts');
  const { HookDecision } = await import('../../src/hooks/decision.ts');
  const { OutsideVerdict } = await import('../../src/hooks/guard-pipeline/outside-verdict.ts');
  const { HookInput } = await import('../../src/hooks/hook-input.ts');
  const { ProjectGuards } = await import('../../src/hooks/project-guards.ts');
  const input = HookInput.parse({ text });
  const projectRoot = process.env.CLAUDE_PROJECT_DIR ?? input?.cwd ?? process.cwd();
  const policy = ProjectGuards.readPolicy({ root: projectRoot });
  const { asks, asksNote } = policy;

  if (!input) {
    console.log(
      JSON.stringify(
        HookDecision.buildTool({
          asks,
          asksNote,
          decision: GuardDecisions.ASK,
          reason: [
            'The hook input could not be read, so this call was not checked for files outside the project (V-B-08).',
            'Confirm only if the call stays inside the project.',
          ],
        }),
      ),
    );
  } else {
    const outcome = OutsideVerdict.of({ input, projectRoot, policy });

    if (outcome) {
      console.log(
        JSON.stringify(
          HookDecision.buildTool({
            asks,
            decision: outcome.decision,
            reason: [outcome.reason],
          }),
        ),
      );
    }
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);

  console.error(`vulcan: the guard-outside hook failed (${message}); run bun install`);

  // The imports may be what failed, so the answer is written by hand, and a project that sets guard.asks to deny is read from the manifest by hand too.
  let isHeldOnCrash = false;

  try {
    const { existsSync, readFileSync } = await import('node:fs');
    const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
    const file = `${root}/.agents/local/vulcan.manifest.json`;

    isHeldOnCrash = process.env.VULCAN_GUARD_ASKS === 'deny';

    if (!isHeldOnCrash && !existsSync(file)) {
      // No local manifest in a project that has a config: a clone that did not sync is held like an unreadable manifest.
      const { readdirSync } = await import('node:fs');

      try {
        isHeldOnCrash = readdirSync(`${root}/.configs`).some((name) =>
          name.startsWith('vulcan.config.'),
        );
        // eslint-disable-next-line @venizia/no-silent-catch -- No .configs folder: no config, nothing to hold
      } catch {
        // No .configs folder: no config, nothing to hold.
      }
    }

    if (!isHeldOnCrash && existsSync(file)) {
      try {
        const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'));
        const guard =
          typeof manifest === 'object' && manifest !== null && 'guard' in manifest
            ? manifest.guard
            : undefined;

        isHeldOnCrash =
          typeof manifest !== 'object' ||
          manifest === null ||
          Array.isArray(manifest) ||
          (typeof guard === 'object' && guard !== null && 'asks' in guard && guard.asks === 'deny');
        // eslint-disable-next-line @venizia/no-silent-catch -- A manifest that exists and cannot be read holds every ask
      } catch {
        isHeldOnCrash = true;
      }
    }
    // eslint-disable-next-line @venizia/no-silent-catch -- the crash path must still print its decision: a hold check that cannot run falls back to ask
  } catch {
    isHeldOnCrash = false;
  }

  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: isHeldOnCrash ? 'deny' : 'ask',
        permissionDecisionReason: [
          'The guard-outside hook failed, so this call was not checked for files outside the project (V-B-08):',
          `  - ${message}`,
          '',
          isHeldOnCrash
            ? 'This project denies every call that would need a human to confirm it (guard.asks: deny). Nothing was run: run bun install to repair the install.'
            : 'Confirm only if the call stays inside the project; run bun install to repair the install, or VULCAN_GUARDS=off to switch the guards off for a session.',
        ].join('\n'),
      },
    }),
  );
}
