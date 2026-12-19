---
title: Process, build and code rules
description: The base rules of the process (P), build and quality (B) and code and writing (C) groups, with what enforces each one.
---

# Process, build and code rules

The rules of the groups P, B and C. The rule file decides if this page and it ever differ ([Rules](/references/rules)).

## Process (P)

Process rules establish reading requirements, design review gates, scope boundaries, and collaborative behaviors:

- `V-P01-001` - Design the surface before the body and get a yes before implementing; a plan needs the human's approval before any code.
  - Enforced by: SOFT
  - For a feature, propose what its users see first: signatures, types, options, config, output
  - Priorities, in order: simplicity > flexibility > completeness
- `V-P00-001` - Update `.agents/knowledge/` in the same change when facts change.
  - Enforced by: SOFT
- `V-P01-002` - Be a partner, not a stenographer.
  - Enforced by: SOFT
  - A wrong instruction: say so with reasoning and a better option; the human decides
  - This never overrides W rules or V-P01-001
- `V-P01-003` - Keep scope to exactly the issue at hand.
  - Enforced by: SOFT
  - Discoveries go to new issues
  - Scope creep is a defect
- `V-P00-002` - Facts about the project's framework and its own packages come from atlas, not memory.
  - Enforced by: SOFT - atlas server instructions and tool descriptions, the rules block of AGENTS.md
  - Before you use an API of the project's framework or of its own packages, look it up with atlas (`symbol`, `search`, `version`, `changes`)
  - A signature, option or behavior recalled from memory is a guess until atlas confirms it
- `V-P00-003` - Reuse before you write, and write new code only for what nothing existing covers.
  - Enforced by: SOFT - vulz-build step 2, the rules block of AGENTS.md
  - Ask first: does it need to exist at all?
  - If it does, look for what already does the job:
    - this repository and its nearest precedent (copy its shape; a second style for something that already has one is a defect)
    - the project's framework (found with atlas, V-P00-002)
    - the language and the runtime
    - the libraries already installed
  - One concept has one implementation: when the same question is answered in several places the bug lives at the seam, so consolidate to one home before building on top
  - Name what you reused
- `V-P01-004` - Ask all open decisions once, with a recommendation.
  - Enforced by: SOFT
  - All open decisions in one numbered round
  - Each with a recommended answer worded so that "yes" accepts it
  - Never ask for a fact you can look up
  - For a reversible choice state the default in one line and continue, inside what V-P01-001 and V-W00-001 allow
  - Stop for an action they reserve, a plan awaiting approval, a change of shape, or a real fork
- `V-P02-001` - Reports lead with the answer, in the reader's form.
  - Enforced by: SOFT
  - Non-trivial work starts with a card: the goal in the user's words, the done claims each with the probe that would show it false, an anti-claim
  - It ends with a done report; "done" without the report is not done
  - Lead with the answer: two lines before any detail
  - Evidence as a table, not prose
  - A long report goes in a file and the message carries the path
  - The owner gets the project's report shape in their own language, with labels and form of address taken from the `owner` config and their profile, never from fixed words
  - Another agent gets the plain format it asked for and nothing more
- `V-P01-005` - Delegate by kind; the brief carries the rules.
  - Enforced by: SOFT - the brief; a subagent-start hook where the tool has one
  - Mechanical work (sweeps, greps, renames, gates, counting) goes to a smaller-model subagent
  - Judgment stays with the main agent, which re-checks what comes back
  - The brief follows `node_modules/@venizia/vulcan/base/references/delegation-brief.md`: goal, files, read-only by default, "no git writes", report shape, under 400 words
  - The rules digest reaches the subagent through the tool's subagent-start hook where one exists, otherwise in the brief
- `V-P02-002` - Name the flow and state where it is.
  - Enforced by: SOFT
  - Only in a project that logs events (`board.events.hooks.use` on); otherwise skip this rule
  - Work that belongs to a flow starts with `vulcan flow add` (no `--flow`), in the owner's language
  - Every other line of the flow carries the id VULCAN printed (`flow set <id>`, the branch name, `vulcan event --flow <id>`); never type an id by hand
  - The state of a flow is what you state, never a guess: `vulcan flow set <id> todo|doing|waiting|ask|done|dropped`
    - state `doing` before you work on it
    - state `ask --next "<question>"` when you wait for the owner, then record the answer
    - state `done` only when all of it is live
    - state `dropped` when it will not be done
  - The board keeps one order of the open flows: move one with `--top`, `--after <id>` or `--end`
  - Keep the steps true in the same command, naming each by the number VULCAN printed (`--done <number>`, `--open <number>`, `--drop <number>`; a new one: `--step "<new step>"`)
  - Read the exit code and what it says: exit 2 does not always mean that nothing was written (a change that may have met another one, or a move that did not settle, has written)
  - In a project that logs events the git guard refuses `git commit`, `gh pr create` and `glab mr create` until a flow can be found (the branch names it, the message carries `Flow: <id>`, or a flow this session wrote is in `doing` or `ask`)
    - never state `doing` only to get a commit through
  - In Claude Code every prompt and session start shows your flow, its state, its current step and the command
    - a `Stop` hook holds your turn once when you edited files more than 30 minutes after your last flow line and last reminder
  - The tasks and the commands are on one page: see [Flows](/references/commands/flow)
  - With atlas, search it with `source: vulcan`
- `V-P02-003` - Every message that reports state opens with the full step map, and the current step is marked on it. The writer never decides a map is unnecessary for a short message.
  - Enforced by: SOFT

## Build and quality (B)

Build rules cover test-first work, evidence from real output, the project's lint and test gates passing with zero warnings before done, saying what was skipped, and creating nothing outside the project:

- `V-B03-001` - Ensure the project's lint and test gates pass with zero warnings before "done".
  - Enforced by: SOFT - the project's own pre-commit, if it has one, runs `vulcan project doctor` and lint
- `V-B00-001` - Run commands and read real output before making claims; provide evidence first.
  - Enforced by: SOFT
- `V-B03-002` - Write the failing test first; never green the suite by weakening it.
  - Enforced by: SOFT
  - no deleted or skipped tests, no loosened asserts, no relaxed strictness, no `any`
  - a red test is information
- `V-B00-002` - Say what you skipped: report plainly what was not done, not checked or left as a shortcut.
  - Enforced by: SOFT - vulz-build step 7 summary, the rules block of AGENTS.md
  - never let a check that did not run read as one that did
  - a deliberate shortcut in code is marked `// SHORTCUT: <what>, <why>, <revisit when>` so it can be found again
- `V-B01-001` - Leave no trace, and none outside the project: everything you create while you work (scratch files, logs, worktrees, clones of other repositories, subagent output) lives in the project's scratch folder, `.agents/tmp` (or the folder `common.local.tmp` names), or under its gitignored `.agents/local/` (`worktrees/`, `clones/`).
  - Enforced by: HARD for the writes the guard-outside hook reads (redirects, `mkdir`, `cp`, `mv`, `tee`, `git clone`, `git worktree add`, `mktemp`...): it asks, or denies with `guard.outside: 'deny'`; it always denies a write into the scratchpad folder a tool offers, and a call it cannot read (a target or a program named by an expansion it cannot resolve), with the way to write it again. SOFT for the rest
  - keep everything always inside the project; each directory's lifetime is in the table below
  - remove what you create when its lifetime ends
  - nothing goes in the system temp directory, the home directory or any other place outside the project
  - the done report says what was removed and what was kept
  - the scratchpad folder an agent tool offers is a system temp directory: never use it, even when the tool's text says to
  - what a tool writes for itself (its task output, its memory) is outside this rule's reach
  - write so the guard can read the call: a script of more than a line goes in a file under `.agents/tmp/<task>/` and runs by its literal path (`bun .agents/tmp/<task>/step.ts`, not `bun -e` with a substitution in it)
  - a redirect target is a literal path, or a variable the same line sets to a literal (`S=.agents/tmp/x; ... > "$S/a"`, `for i in 1 2`), never `$(...)` or a variable set elsewhere
- `V-B03-003` - A test file is `src/__tests__/<topic>/<name>.test.ts`, where `<topic>` is the source folder it covers, and a test proves behaviour through the public entry.
  - Enforced by: SOFT - `vulcan check layout` exempts test files; review; grep for `.test.ts` outside `__tests__`
- `V-B00-003` - An empty or green result is not evidence until a positive control has shown the check can produce a result. Watch the check fail on a case it must catch, and report the file and line it touched.
  - Enforced by: SOFT

### Where agent files live, and when they go

`vulcan project sync` creates the scratch folder `.agents/tmp` (or the folder `common.local.tmp` names) and, under the gitignored `.agents/local/`, the folders `worktrees/`, `clones/`, `cache/`, `reports/` and `prototypes/`. Nothing an agent creates goes outside the project. Scratch files go in `.agents/tmp/<task>/` and go when the task ends; a worktree goes when its branch is merged or abandoned, and a clone when the research that needed it is reported. What each folder of `.agents/local/` holds, when it goes and which `vulcan project clean` flag takes it is in [The .agents folder](/guides/core-concepts/the-agents-folder#what-is-in-local-and-when-it-goes).

What the agent tool writes for itself (its task output, its memory) is outside what VULCAN controls. The scratchpad folder it offers is not: it is a system temp directory.

## Code and writing (C)

Code and writing rules define TypeScript standards, parameter limits, naming patterns, and documentation constraints:

- `V-C06-001` - Use English only in code: identifiers, comments, commit messages, logs, and docs; Vietnamese belongs in chat.
  - Enforced by: SOFT
- `V-C05-001` - Fold every argument you can into a single options object in the first position, with at most 5 parameters: `fn({ key, value })`, not `fn(key, value)`.
  - Enforced by: LINT (at most 5 positional parameters: `@venizia/max-params-own`, `venizia/…` up to dev-configs 0.5.0-8) in a project that uses the `bun lint` preset of `@venizia/dev-configs`, + SOFT
  - One parameter is not an exception: `isValidName({ name })`, not `isValidName(name)`.
  - A second parameter is allowed only where the first object cannot carry it, for example a repository method that takes its data and its query options separately.
  - Mixing the two styles in one interface is itself the defect.
  - Options that serve one concern live in one named sub-object, not as prefixed siblings: `{ limit: { default, max } }`, not `{ defaultLimit, maxLimit }`.
  - A shared prefix or suffix across sibling names marks a scattered group.
  - This is for new code; an existing shape changes when it is touched.
- `V-C08-001` - Never abbreviate identifiers: `ProductRepository` not `ProductRepo`, `ProductDocument` not `ProductDoc`; type parameters too (`TDocument`, not `TDoc`).
  - Enforced by: SOFT
  - A project lists its own exceptions in its rules (for example `tz` for a time zone).
- `V-C03-001` - Log a caught error and act on it, return early, use a `switch` over a long if-else chain, and use no `any` where a type exists.
  - Enforced by: LINT (the `bun lint` preset of `@venizia/dev-configs`: braces `curly`, floating promises, a block per case `unicorn/switch-case-braces`, and after 0.5.0-8 a `default` in every `switch` `default-case`, tests exempt; no silent catch `@venizia/no-silent-catch`) + SOFT
- `V-C02-001` - A comment states a lasting fact the code cannot show (a constraint, an external contract, a non-obvious invariant) or is public-API TSDoc.
  - Enforced by: SOFT
  - One to three lines.
  - Never a decision, history, an issue or PR number, or a review note.
  - Delete a comment that repeats the code.
  - An exported declaration may carry TSDoc when it tells the reader what the name and the types do not.
    - A summary first, `@param`/`@returns` without `{type}`, `@default`, `@deprecated` with what replaces it, and `@example` when use is not obvious.
    - On the declaration itself.
    - It stays within the three-line limit except an `@example`.
  - Write it when you write or change that export, never as a sweep.
  - A TSDoc that no longer matches the code is wrong and is fixed in the same change.
  - Machine directives and the `// SHORTCUT:` marker of V-B00-002 stay.
- `V-C09-002` - No explicit cast in new code: `as X`, `as any`, `as unknown as X` and `as never` assert nothing; they silence the compiler where the type is wrong.
  - Enforced by: SOFT - lint (`typescript/consistent-type-assertions` of the `bun lint` preset of `@venizia/dev-configs`, as a warning; shortened once it is an error)
  - Fix the type instead: a generic on the setter, a narrower parameter, a typed helper, `satisfies`.
  - A pre-existing cast is removed when the line is touched, never copied.
  - Generic parameters are full words (`ApplicationType`, `TDocument`), never `App` or `TDoc` (V-C08-001).
- `V-C06-002` - Simple first is the top priority of all work, second only to correctness and safety: simplest design, least code, highest performance, reuse first.
  - Enforced by: SOFT
  - Complexity must buy correctness, speed or safety the simple version cannot, and the artifact says what it bought.
  - Something a reader cannot follow in one pass is a defect even when it works.
  - Fix the root cause with the smallest change; never layer an abstraction on a misdiagnosed problem.
  - Small means the code holds only what the task needs, not golfed.
  - No clever one-liners to save lines, and no code for a need nobody has yet.
  - Small never cuts safety: saving code never removes input validation, error handling, security checks or data safety.
- `V-C02-002` - Docs style: hyphen `-`, never an em-dash or en-dash; a brand is spelled the way its owner spells it (VULCAN, never "Vulcan"); English prose.
  - Enforced by: SOFT - `okf check --strict` (bundle)
  - The human-facing docs site stays native to its generator (for example plain VitePress, no custom components or theme CSS) unless the project's own rules name an exception.
  - The knowledge bundle is agent-facing; never conflate the two.
- `V-C08-003` - Our types are camelCase.
  - Enforced by: LINT (naming convention) + SOFT
  - A snake_case wire name exists only at the mapper boundary, through a string-literal key, never through a lint-disable.
- `V-C09-003` - Prefer compile-time types derived from their definitions (`typeof schema`, `z.infer<typeof Schema>`, `ReturnType<typeof build>`) over hand-maintained copies.
  - Enforced by: SOFT
  - A copy drifts the day its source changes.
  - A project's stack (framework, ORM, validator) is a project rule, not a base rule.
- `V-C05-004` - The options object (`V-C05-001`) is named `opts` and is destructured on the first line of the body. A type guard is the one single-parameter exception: it takes its value positionally, because a predicate `value is T` cannot narrow a property of `opts`.
  - Enforced by: SOFT - review; `rg -e '\(options\??: ' -e '\(params\??: ' -e '\(args\??: '` lists every deviation
- `V-C07-003` - Within one folder, a file `<stem>.ts` and a folder `<stem>/` never exist together (`metadata.ts` next to `metadata/`). Import paths drop the extension, so `@/metadata` names both, and the resolver picks the file. Give the file a role name, or move it into the folder as `index.ts` and let the barrel re-export it.
  - Enforced by: SOFT - review; `find` for a name that is both a file stem and a folder at the same level
- `V-C06-003` - The head of a `for...of` or `for...in` loop holds a name, never a call: assign the call to a `const` first, then loop over the `const`.
  - Enforced by: LINT (`@venizia/no-call-in-loop-head`) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1, + SOFT
- `V-C06-004` - Blocks nest at most 3 levels deep inside a function. Deeper code is split into a function or flattened first.
  - Enforced by: LINT (`max-depth` set to 3) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1, + SOFT
- `V-C06-005` - An arrow function always has a block body with an explicit `return`. There is no implicit return, not even `(x) => x.id`.
  - Enforced by: LINT (`arrow-body-style` set to always) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1, + SOFT
