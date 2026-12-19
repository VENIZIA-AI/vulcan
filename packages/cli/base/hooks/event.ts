/**
 * Event log hook (`event.ts <agent>`: Claude Code when none is given, or `antigravity` or `omp`, whose payload `src/events/event-input.ts` maps onto Claude's; SessionStart, SubagentStart, SubagentStop and PostToolUse of SendMessage, Bash and the edit
 * tools): appends at most one line to the agent event log (src/events/hook.ts) when the manifest says `events.log` is
 * on; a Write, Edit, MultiEdit or NotebookEdit call writes no line, only the time of the session's last edit, for the
 * Stop hook. It stores names and short labels only - never a message body, the last reply, a command, a path or
 * anything of a tool's input or result, except the class of a `Bash` call (a commit, a pull request opened or merged:
 * the command is read here only to classify it and never logged; a shell call that reads the rules, `vulcan rules get` or
 * `rules search --get`, writes a `rules-read` line), and, at a subagent's stop, the transcript of that
 * subagent, of which only the ids, the model and the token counts are read and stored.
 *
 * It fails OPEN and says nothing on stdout: input it cannot read, a missing module or a write that fails
 * pass with a note on stderr, and the agent is never held. It imports only the events module, no config and
 * no zod, because it runs on every session event. `VULCAN_GUARDS=off` switches it off.
 */

// A module, so the awaits below are top-level; it has no static import, by design.
export {};

if (process.env.VULCAN_GUARDS === 'off') {
  process.exit(0);
}

try {
  const [{ EventHook }, { EventInput }] = await Promise.all([
    import('../../src/events/hook.ts'),
    import('../../src/events/event-input.ts'),
  ]);
  const agent = process.argv[2] ?? EventInput.CLAUDE;

  if (!EventInput.AGENTS.includes(agent)) {
    throw new TypeError(`unknown agent '${agent}'`);
  }

  const stdin = await Bun.stdin.text();
  const parsed = EventInput.parse({ agent, text: stdin, hookCwd: process.cwd() });

  if (parsed === undefined) {
    throw new SyntaxError('unreadable input');
  }

  const { input } = parsed;
  // Claude Code names its project; another agent's is its own (a `CLAUDE_PROJECT_DIR` left in the shell is not this agent's), and who wrote the line is its session, not Claude's.
  const env: Record<string, string | undefined> = { ...process.env };

  if (agent !== EventInput.CLAUDE) {
    delete env.CLAUDE_PROJECT_DIR;
  }

  // The adapter's actor overrides one inherited from the shell that started the agent, or a parent and its children would be written as one.
  if (parsed.actor !== undefined) {
    env.VULCAN_ACTOR = parsed.actor;
  }

  // The flow fold is loaded only for a commit or a pull request, the calls that must know whether a flow is over.
  let isOver;
  let refuses;
  let activity;
  let isHeadMoved;
  let lookup;
  // The project of the payload `cwd` through `rootOf`, as the CLI finds it, else the one the agent named.
  const { EventSettings } = await import('../../src/events/settings.ts');
  const root = EventSettings.hookRootOf({
    input,
    fallback: parsed.root ?? env.CLAUDE_PROJECT_DIR ?? process.cwd(),
  });

  // Only a line that names git, gh or glab is read as a command; every other shell call costs nothing more here.
  const call = input?.tool_input;
  const command =
    typeof call === 'object' && call !== null && 'command' in call ? call.command : undefined;

  if (
    input?.tool_name === 'Bash' &&
    typeof command === 'string' &&
    /\b(git|gh|glab)\b/.test(command)
  ) {
    const found = await import('../../src/hooks/git-activity.ts');

    const detail = found.GitActivity.describe({ command });

    // A commit outside the project (a `cd` or `git -C` that leaves it, or a place the line does not make clear) is not this project's work, and
    // an amend adds no new work, as for the flow guard: neither logs a line here.
    activity =
      detail?.activity === 'commit' &&
      (detail.isAmend ||
        !found.GitActivity.isHere({
          detail,
          cwd: typeof input.cwd === 'string' ? input.cwd : root,
          root,
        }))
        ? undefined
        : detail?.activity;
    isHeadMoved = detail?.isHeadMoved;

    if (activity !== undefined) {
      const state = await import('../../src/events/flow-state.ts');

      isOver = state.FlowState.isClosed;
      refuses = state.FlowState.isOver;
    }
  }

  // A line that names the rules lookup is told by its class; the command itself is never logged.
  if (input?.tool_name === 'Bash' && typeof command === 'string' && /\brules\b/.test(command)) {
    const found = await import('../../src/rules/lookup-command.ts');

    lookup = found.RulesLookupCommand.describe({ command });
  }

  EventHook.run({
    root,
    input,
    env,
    ...(isOver === undefined ? {} : { isOver }),
    ...(refuses === undefined ? {} : { refuses }),
    ...(activity === undefined ? {} : { activity }),
    ...(isHeadMoved === undefined ? {} : { isHeadMoved }),
    ...(lookup === undefined ? {} : { lookup }),
    ...(parsed.source === undefined ? {} : { source: parsed.source }),
  });

  // A subagent that stopped: its tokens go to the log, on the flow of its branch, else its parent session's. A meter that fails is its own note
  // and never undoes the line already written.
  if (input?.hook_event_name === 'SubagentStop') {
    try {
      const meter = await import('../../src/events/usage.ts');

      meter.UsageMeter.recordSubagent({ root, input, env });
    } catch (error) {
      console.error(
        `vulcan: the token meter failed (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }
} catch (error) {
  // Input that is not JSON is not echoed: Bun's parse error quotes it.
  const reason =
    error instanceof SyntaxError
      ? 'unreadable input'
      : error instanceof Error
        ? error.message
        : String(error);

  console.error(`vulcan: the event hook failed (${reason}) - the event is not logged`);
}
