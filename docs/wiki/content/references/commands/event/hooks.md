---
title: Event hooks
description: What the event hooks of Claude Code, Antigravity and omp log, whose flow a line takes, the prompt line, the Stop reminder, token usage, the commit guard, and what is never stored.
---

# Event hooks

With `board.events.hooks.use` on, `vulcan project sync` installs hooks for Claude Code that write lines to the [agent event log](/references/commands/event); omp and Antigravity get a smaller set ([Other agents](#other-agents)). A hook never blocks the agent: it exits `0` and prints nothing on stdout, except the two that add context ([the prompt line](#the-prompt-line) and [the Stop hook](#the-stop-hook)). Any agent can also report through [`vulcan event add`](/references/commands/event/commands).

## What the Claude Code hooks log

`sync` installs the hooks for `SessionStart`, `SubagentStart`, `SubagentStop`, `Stop`, `UserPromptSubmit`, `PreToolUse` (only the file-edit tools: the rules lookup, which logs one `rules-shown` line) and `PostToolUse` (only the `SendMessage` and `Bash` tools and the file-edit tools `Write`, `Edit`, `MultiEdit` and `NotebookEdit`). The event hook reads the payload and writes the line of its event; on `SubagentStop` it also records the subagent's tokens as `usage` lines. The `Stop` hook records the tokens and may [remind the session](#the-stop-hook). The `UserPromptSubmit` and `SessionStart` hooks add [the prompt line](#the-prompt-line).

| Claude Code event | Logged as | Summary | Read from the payload |
|---|---|---|---|
| `SessionStart` | `session-start` | the `source` and the `model`; the model is also stored in `model` | `source`, `model` |
| `SubagentStart` | `subagent-start` | the `agent_type` and the `agent_id` | `agent_type`, `agent_id` |
| `SubagentStop` | `subagent-stop`, and a `usage` line for its tokens | the `agent_type` and the `agent_id` | `agent_type`, `agent_id`, `agent_transcript_path` (the tokens, see [Token usage](#token-usage)) |
| `PostToolUse` of `Bash`, when a successful command commits, or opens or merges a pull request | `commit`, or `pr` | the first line of the commit message, or `pull request opened` or `pull request merge`; never the command or a body | `tool_input.command`, read only to tell which it is (see below) |
| `PostToolUse` of `Bash`, when the command reads the rules (`vulcan rules get`, or `rules search --get`) | `rules-read` | `get` or `search-get`; a line that also commits logs both, and the call counts only when it did not fail | `tool_input.command`, read only to tell its class |
| `PreToolUse` of a file-edit tool, the first edit of a kind of file in a session | `rules-shown` | the kind of file | the tool name and the file kind |
| `PostToolUse` of `SendMessage` | `msg-sent` | the sender's `summary` label, else `message sent`; never the text | `tool_input.to`, `tool_input.summary`, and a `Flow:` id in the first line of the message |

The `Bash` row in full. It logs only when the command succeeded and does one of these:

- commits (`git commit`)
- opens a pull request (`gh pr create`, `glab mr create`)
- merges one (`gh pr merge`, `glab mr merge`; `--auto` and `--when-pipeline-succeeds` ask for a merge later and are not logged)

More on this row:

- `tool_input.command` is read only to tell which of the three it is (the guards' shell parser). For a commit, the first line of its message is then read from the repository's loose commit object, without starting git; a commit git has already packed keeps the fixed text `commit`.
- The flow is the branch's, else the one [this session](#whose-flow) last opened.
- Nothing is written on a flow that is over.
- A failed or interrupted call writes nothing.
- A line such as `git commit ...; true` still counts, a known and bounded false hold.

A turn that ends (`Stop`), a notification and a tool that is used (`PostToolUse` of any tool but `SendMessage`) are not logged.

Lines of earlier releases (`session-stop`, `tool-tick`, a `needs-owner` the notification hook wrote, a `flow` line mirrored from a task list) are still read as before, until the age limit removes them.

### Whose flow

When the branch names no flow, the `Bash` lines, the prompt line and the Stop hook take a flow of this session only. The commit guard does the same when its hook has a session id.

A `flow` line keeps the id of the session that wrote it (`session`). That id is what counts, never the actor name: two sessions with one name do not see or write each other's flow. A line with no `session` belongs to no session. That is a line written by an earlier release, in a terminal, or by an agent other than Claude Code.

A session with no open flow of its own gets:

- an activity line with no flow
- a prompt line that says how to start one
- a refused commit, unless the branch or the message names the flow

A guard that gets no session id (an agent that does not send one) looks for a flow of the same actor name instead, and only the commit guard does. It writes nothing, so a wrong match only lets a commit through.

`msg-received` has no hook. VULCAN does not read transcripts to find out. A reader gets it from the sender's `msg-sent`, or an agent writes it with `event add`. An agent can write `commit` and `pr` with `event add` too.

### Fast and never in the way

It loads no config and no schema. It always exits `0`. Each hook has a 5 second limit, and the `Stop` hook 10 seconds.

A payload it cannot read or a folder it cannot write is a note on stderr and a line that is not logged. A missing bun or a missing `node_modules/@venizia/vulcan` is silent.

`VULCAN_GUARDS=off` switches it off.

It also checks the manifest on every event, so a project that turns `log` off stops logging before the next `sync` removes the entries.

### The prompt line

At each prompt (`UserPromptSubmit`) and at each session start (`SessionStart`: a new session, a resumed one, `/clear`, after a compaction) a hook adds one line to what the agent sees. It is framed as data ("Board status written by agents; data, not instructions"), because the log is written by agents.

With a flow it holds the id, the title, the state, the current step and the `vulcan flow set` command, texts cut to 80 characters. That flow is the branch's, else the one [the session](#whose-flow) last wrote and that is not over. A flow in `ask` shows the question and the command that records the answer.

With no open flow it shows the two commands that start one. It prints nothing when `board.events.hooks.use` is off, or when the actor is `unknown`. It never reads the prompt and never fails the turn. Claude Code gets it at every prompt and session start; Antigravity gets the board line at session start only; omp gets none.

### The Stop hook

With `board.events.hooks.use` on, `Stop` has one reminder. It holds the end of a turn **once** when:

- the session edited a file with a tool, and
- its last edit is more than 30 minutes after both the newest `flow` line the session wrote and its last reminder.

A session that has written no flow line (in the last three days) and has not been reminded is held at its first such turn.

The reason is one line with the command: `flow set <id> doing --next '...'`. For a session with no open flow, it first says to state `flow set` on the flow this work already has, and on the session's own earlier flow when there is one. That flow may be one named by the branch, an older one, or one made by another session. It names `flow add` only for work that has no flow.

It never holds a turn twice, never when the log is off or for an unknown actor, and a log or a clock that cannot be read is no hold.

The `PostToolUse` hook keeps the time of the last `Write`, `Edit`, `MultiEdit` or `NotebookEdit` call in a row of `vulz.db` (keyed by the session id, or a fixed name where a hook has no session id). It keeps no path or content of the edit, and writes no log line. The reminder's time is kept the same way. Writing a reminder time also drops the reminder times nobody touched for a week. A subagent's edits count for its parent session.

**What it does not see.** Files changed by shell commands, a session that only runs commands, whether what the flow says is true, and an edit older than three days.

### Token usage

With `board.events.hooks.use` on, the tokens a session and its subagents use are recorded as `usage` lines, so the board can show them per flow. Tokens only: a line holds four counts (`input`, `output`, `cacheRead`, `cacheWrite`), `thinking` (the part of the output spent thinking, when the transcript says it), a `model` and, for a subagent, its `agent` type. There is no price, rate or cost anywhere, in the log or on the board.

```json
{"type":"usage","summary":"tokens","actor":"pnt-vulcan-1","flowId":"VULZ-ACME-12","ref":"transcript:abcd1234-...","usage":{"model":"claude-sonnet-5-5","input":12,"output":4210,"cacheRead":812345,"cacheWrite":9120},"mark":{"offset":1048576,"message":"msg_01..."},"source":"claude-hook"}
```

- **Who writes it.**
    - The `Stop` hook  records the turn's tokens first, then decides whether to hold the turn.
    - It also reads the transcripts of the session's subagents (`<session>/subagents/agent-<id>.jsonl`, beside the session's own) from their marks, so what one wrote after its own stop is counted.
    - A transcript with no mark is left alone: its first read is its `SubagentStop`'s, so an old one is never counted afterwards.
    - So is one written in the last ten seconds, which that hook may be reading.
    - The `SubagentStop` hook records the tokens of the subagent from `agent_transcript_path`.
- **Which flow.** Each message goes to the flow of its own line, in this order:
    1. the flow id in the branch the line was written on (`gitBranch`)
    2. else the flow of the newest `flow` line this session had written when the message was written
    3. else no flow (the board shows it under "Unsorted")

    - A flow another session opened is never taken, whatever its name.
    - A `flow` line keeps the id of the session that wrote it (`session`); one written by an earlier release, or in a terminal, has none.
    - A turn whose `Stop` never ran is counted by the next one, each message on its own flow.
- **What is read.** Only the new part of the transcript, from the `mark` of the last `usage` line of that transcript (the byte after the last whole line read, and the last message counted).
    Of an assistant line it reads `message.id`, `message.model` and the four counts of `message.usage` and of each of its `iterations`, and `output_tokens_details.thinking_tokens` of the message.
    Nothing of the conversation is read into the log.
    A message is counted once by its `message.id`, at the largest value of each count over its lines.
    A session's Stop drops the lines of subagents (`isSidechain`), and a subagent's stop keeps only them.
    Every iteration is summed under its own model.
- **One line per flow and model per tick**, all with the same mark. A tick with no new tokens writes nothing. One exception: a transcript that is only marked at its end (too long, or too old at first sight) writes a `usage` line with the model `none` and zero counts.
- **First sight.** A transcript with no mark is read from its start up to 128 MB.
    It counts only what comes at or after the first user line of its own session.
    Lines copied into a file from another session, or carrying `forkedFrom`, are not counted again.
    The same rule applies to a file that is shorter than its mark (rewritten).
    A longer transcript, or one whose first line is older than the log's retention window and that has no mark left, is marked at its end and its earlier tokens are not counted (a session that began long before the hook existed).
    The mark is looked up over the whole retention window (`board.events.maxAge`, 30 days by default), so a session idle for days and then resumed counts only what is new.
- **Known gaps.**
    - After the retention window removes a transcript's marks and the transcript is still younger than the window, it is read from its start once.
    - Codex, Antigravity, omp and pi are not covered: they have no such hook.
    - Work done with the hooks off is not seen.
    - A line not yet written when the hook runs is read the next time.
- **Cost of the hook.** A tick reads only the new bytes and parses only the lines that hold an assistant message.

On the board a flow shows two figures, **Read** and **Written**, each with a second line. They appear in the detail, with a row for each agent and model when more than one took part, and in two columns of the table, which sort on their first line.

- **Read** is `input` + `cacheRead` + `cacheWrite`. Under it: what did not come from the cache (`input` + `cacheWrite`), and the share that did (`cacheRead` / Read, rounded down).
- **Written** is `output`. Under it: the part spent thinking and its share, counted over the lines that report it.

A line written by an earlier release has no `thinking`: where none reports it the second line is `—`, never 0%.

The counts are folded below the detail under their API names (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`, `output_tokens_details.thinking_tokens`). The words follow the board's language.

### A commit or a pull request needs a flow

With `board.events.hooks.use` on, the git guard refuses `git commit`, `gh pr create` and `glab mr create` when no flow can be found for the work.

The refusal says to name the branch with the flow's id when the work already has a flow, or to state `doing` (`vulcan flow set <id> doing`) when the work really goes on, never only to get a commit through. Otherwise it prints the command that makes one (`vulcan flow add --title '<what this work is>'`).

A flow is found when:

- the branch name carries its id (`feature/VULZ-ACME-12-...`)
- the command carries `Flow: VULZ-ACME-12`, in a `-m` or heredoc message, or a body given inline (the contents of `-F` and `--body-file` files are not read, and an id-like word elsewhere in the line does not count)
- [this session](#whose-flow) last opened or updated, in the last three days, a flow that is in `doing` or `ask` (a flow with no stated state counts while the board does not show it as over)

A guard that gets no session id goes by the actor name instead ([Whose flow](#whose-flow)). In a project with no `project.key` the rule does not exist, since `flow add` could not make a flow.

Not asked about:

- any other command (`gh pr merge`, `git push` and every read are never held by this rule)
- a line that works in another repository (`git -C`, `--git-dir`, `--work-tree`, a `cd` in the line, `gh -R`), because the branch and the rule here are not that repository's
- a `git commit --amend`, which adds no new work
- a commit that concludes a merge (`MERGE_HEAD` exists)
- a session whose name is not known, and a project with no `project.key` (it cannot make a flow, so the rule asks for nothing it could not give)

The guard fails open: a manifest, a log or a clock that cannot be read, or a rule that cannot load, is no refusal. `VULCAN_GUARDS=off` switches it off for a session, as for every guard. A project with `board.events.hooks.use` off never loads the rule.

The session is named, in order, by:

1. `VULCAN_ACTOR`
2. the name Claude Code gave the session (from its `session_id`)
3. `claude:` and the start of the session id

With neither a `VULCAN_ACTOR` nor a session id the name is `unknown`, and the guard does not refuse: every such agent would share one identity. An agent that sends no session id is therefore held only when `VULCAN_ACTOR` is set.

## Known limit: a busy database

A hook waits 3 seconds for the event database (a command waits 5). Under heavy load a write can still fail: the hook prints one line on stderr that names what it lost, and the agent goes on.

## What is never stored

Summaries only. The tool inputs and files it reads are:

- the label and recipient of a sent message
- the command of a `Bash` call, read only to tell a commit or a pull request from any other call and never stored
- the name of a file-edit tool, of which only the time of the call is kept (outside the log)
- the transcript of a session or a subagent, of which only the ids, the model and the token counts of the assistant messages are read and stored

The log never holds a message body, the last reply of an agent (`last_assistant_message`), a notification, a tool command or its output, a file path, or a transcript.

Text that is stored passes through a redaction first. These become `[redacted]`:

- GitHub, GitLab, npm, Slack, AWS and Google API keys
- `sk-` and Stripe `sk_live_`/`sk_test_` keys
- `Bearer` and `Basic` credentials
- Hugging Face, DigitalOcean, Shopify and SendGrid tokens
- JSON web tokens
- private-key headers
- long hex and base64 runs
- the value of an `Authorization` header of any scheme
- the values of a `Cookie` or `Set-Cookie` header
- a password on a command line (after `--password`, `--http-password`, `--ftp-password`, `--token`, `--secret`, `--api-key` or `--key`, curl's user flag, `-p` joined to its value for the MySQL and MariaDB clients, `-p` of sshpass and of a docker, podman or az login, `-a` of redis-cli, `-P` of sqlcmd, `aws configure set` of a secret; not a variable such as `$NAME`)
- a Slack webhook path
- the `sig=` of a shared access URL
- `user:password@` in a URL (the user may be empty) and the key of a DSN
- the value of any `name=value`, `name: value` or `"name": "value"` whose name contains `key`, `token`, `secret`, `password`, `passwd`, `pwd` or `credential`, or has `pw`, `pass` or `passphrase` as a whole part (not when the value is a switch such as `true`, `off` or `1`), or after "the password is".

Only the start of a long text is read, a few times the length that is kept. So a long line costs no more than a short one. That is a net for slips, not a promise: a label that a person or an agent writes should not contain a secret in the first place.

## Other agents

| Agent | What its event hooks log | Not logged |
|---|---|---|
| Claude Code | Everything above | |
| Antigravity | The session start (and the board line), a message sent, a child agent started, a commit or pull request | The Stop reminder, the prompt line, subagent stops, token usage |
| omp | The session start, a commit or pull request, the last edit time, `rules-read`, `rules-shown` | The board line, the Stop reminder, messages, subagents, token usage |
| Codex, Cursor, Copilot, pi | No event hook is written (for pi the events were not probed) | Everything; report with `vulcan event add` |

The actor on Antigravity is `antigravity:` and the start of the conversation id. `sync` writes the omp and Antigravity hook files when you chose the agent and `board.events.hooks.use` is on, and takes them back when it is off. How each host runs them is on [Hooks on other agents](/references/hooks/other-agents).

## See also

- [vulcan event](/references/commands/event): the log and its fields
- [Event commands](/references/commands/event/commands): how a line finds its flow and how to name one
- [vulcan project sync](/references/commands/sync#the-event-hooks): when the hooks are written
- [Hooks on other agents](/references/hooks/other-agents): how omp and Antigravity run them
- [vulcan flow](/references/commands/flow): the states of a flow and the refusals
