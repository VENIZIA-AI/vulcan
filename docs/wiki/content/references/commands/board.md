---
title: vulcan board show
description: Fold the agent event log, and GitHub or GitLab when gh or glab can read it, into flows and write one read-only HTML page.
---

# vulcan board show

`vulcan board show` shows what your coding agents are doing as one HTML file: each flow, whose turn it is, its current step, and what waits for you.

It reads the [event log](/references/commands/event/) of the project. When `gh` can read the repository it adds the pull requests, their checks and their reviews.

A project on GitLab sets [`provider`](/references/configuration/board#board-provider) and gets merge requests, approvals, pipelines and commits through `glab`.

The command writes the file and prints its path. Nothing is posted or changed anywhere else.

```text
$ bun node_modules/.bin/vulcan board show --open
board: event log: 142 line(s) in /path/to/project/.agents/local/vulz.db
board: github: VENIZIA-AI/vulcan 18 pull request(s) since the date (the newest 30 are asked for)
/path/to/project/.agents/local/reports/board.html
```

The event log is what the board is made of. GitHub or GitLab is a bonus: a project that has no `gh` or `glab` access gets the same board from its events alone. `--no-github` leaves out whichever host the project uses (the flag keeps its name).

## Install

The board is a package of its own, `@venizia/vulcan-board`, at the same version as `@venizia/vulcan`:

```bash
bun add -d --exact @venizia/vulcan-board@<the version of @venizia/vulcan>
```

Without it, `vulcan board show` and `vulcan board serve` exit 2 and print that command.

## Usage

```text
vulcan board show [--out <file>] [--open] [--since <date>] [--repo owner/name]... [--no-github]
vulcan board serve [--port <n>] [--open] [--since <date>] [--repo owner/name]... [--no-github]
```

- `--out`: The file to write. Default `.agents/local/reports/board.html`, relative to the project.
- `--open`: Open the file in your browser when it is written (`xdg-open`, `open` or `explorer.exe`).
- `--since`: Read events and pull requests changed at or after this date, such as `2026-11-03` or `2026-11-03T09:00:00Z`.
  - Default: the last 7 days.
  - A flow with a stated state that is open, or has a line since then, keeps its state, heading and steps however old, as long as the log keeps them (30 days by default).
  - From before the date the page reads only the newest work order and, of each such flow, its newest `flow` line and the line that states its state when that is another one.
- `--dir`: gone. It exits 2 and says so; the events are in the database `.agents/local/vulz.db` of the project.
- `--repo`: A repository, `owner/name`; on GitLab a project path of any depth, `group/sub/name`. Repeat it to read several, such as three repositories on one board. Default on GitHub: the repository `gh` finds for the project folder (`gh repo view`). Default on GitLab: the project of `git remote get-url origin`, used only when its host is the configured `board.provider.host`. When none is found, the host is skipped with a note.
- `--no-github`: Do not read GitHub, or GitLab when `board.provider.type` is `gitlab`.
- `--port`: `serve` only: the port to listen on. Default `4317`; `0` takes any free port.

Exit codes:

- `0` written, or `serve` stopped with Ctrl+C
- `1` the file cannot be written, or `serve` cannot start
- `2` bad input:
  - an unknown date
  - a `--repo` that is not `owner/name` or a longer project path
  - an unknown flag
  - a flag that takes one value given twice
  - `--port` outside `serve` or not a number from 0 to 65535
  - `--out` with `serve`

The flags `--open`, `--no-github` and `--repo` may be repeated.

Run in a subfolder, it uses the project of that folder, as [vulcan event](/references/commands/event/) does.

## Serve it live

`vulcan board serve` serves the same page on your own machine (it listens on `127.0.0.1`) and sends the open page a new snapshot when the event log changes, so it updates with no reload. The open flow, the tab and the scroll position stay. The static `vulcan board show` file works as before.

```text
$ bun node_modules/.bin/vulcan board serve --open
board: serving; press Ctrl+C to stop. If your browser does not open vulz-board.venizia.ai.localhost, use http://127.0.0.1:4317/?t=4f0c2a9e8b7d41c6a5e3f1d2b0a98c77
http://vulz-board.venizia.ai.localhost:4317/?t=4f0c2a9e8b7d41c6a5e3f1d2b0a98c77
```

It prints one line on stdout, the address with this run's token; open that address. The name is `vulz-board.venizia.ai.localhost` by default, or the project's own [`board.page.hostname`](#names-logo-and-faces). A browser resolves any name that ends in `.localhost` to your own machine by itself ([RFC 6761](https://www.rfc-editor.org/rfc/rfc6761)), so no DNS entry or hosts file is needed. A line on stderr gives the same address with `127.0.0.1`, for a browser that does not resolve `.localhost` names. Chrome and Firefox load it here, over IPv4 (the server listens on `127.0.0.1` only, and neither tries `::1` first); Edge is documented to; Safari is NOT VERIFIED. When the port is busy it takes a free one and says so on stderr. Ctrl+C or SIGTERM stops it with exit code 0.

GitHub is read at most once a minute, whatever the log does.

The header says `live`; when the stream drops it says `disconnected, retrying`, keeps showing the board and reconnects with a growing wait (1 s, 2 s, 4 s, up to 30 s). A snapshot over 20 MB is not sent, and the header says to reload.

`serve` refuses to start (exit code 1, with the reason on stderr) when the log cannot be read at start; if a later read fails, the page keeps the last board and one line on stderr says why.

**Start it with the session.** On your own machine, `{ "board": { "serve": { "autoStart": true } } }` in `.agents/local/profile.json` (not committed: one person's choice must not start a listener on a teammate's machine) makes the `SessionStart` hook start `vulcan board serve --port 4317` from the project's own `node_modules`, when `board.events.hooks.use` is on and no VULCAN board already answers there. The hook asks the port with one short `GET`: a VULCAN board answers every refusal with an `x-vulcan-board` header carrying its version and an `x-vulcan-board-root` header naming the project it serves (its real path, through `encodeURI`). A board of this project at the running version is left as it is; a board of this project at another version is asked, over a `POST /__vulcan/stop` that only answers with the `x-vulcan-board-stop` header (a browser page cannot set it cross-origin, and the board answers no CORS), to stop, and a new one is started when the port frees; the hook waits up to a few seconds for that. A board of another project, a board from before 0.5.0-18 (it names no project, so it is never asked to stop), a board that does not answer the stop, and something else on the port are left as they are: one line in the log and on the hook's stderr names what holds the port, and how to stop a board that has to be stopped by hand.

The server gets a trimmed environment (`PATH`, `HOME`, `TMPDIR`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `LANG`, `LC_*`): no session id, actor or key. It reads no `.env` and no `bunfig.toml` of the project.

If `@venizia/vulcan-board` is not installed, or is at another version, the hook starts nothing. One line in the log says why and gives the install command.

An explicit `--port` is strict: if the port is busy the server exits with `board: cannot serve`, so two sessions that start in the same moment leave one board and no orphan on another port (without `--port`, a busy port still falls back to a free one).

The output, which holds the address with this run's token, goes to `.agents/tmp/board-serve.log` (readable by you only): open the address from there. The board does not stop with the session that started it. The port is always 4317 here.

`vulcan project doctor` notes `autoStart` with the log off, or with no board it can run.

**What protects it.** It listens on `127.0.0.1` only, with no flag to change that.

Every request must carry the token of this run (128 random bits, new on each start, and never written to the event log; with `--open` it is also written for a few seconds to one file, see below), a `Host` of `127.0.0.1`, `localhost` or the configured name, each with the port, and, when the browser sends one, the same origin. Another `.localhost` name is refused: a page on `evil.localhost` cannot read the board. Anything else is refused with 403 and no body, so another web page or a DNS-rebinding page cannot read the board.

Only `GET` is answered, on the page and the stream, and the server writes nothing of the project; with `--open` it writes one short-lived page, described below.

The board is built by the same code as `vulcan board show`, so it runs `git config user.name` once at start and `gh` at most once a minute (not with `--no-github`).

At most 8 pages can listen at once; a page that does not read what it is sent skips messages instead of piling them up. The page is served with a strict Content-Security-Policy, `no-store` and `no-referrer`.

**What does not.** The token is in the address, so it is in the history of your browser. `--open` keeps it out of the argument list of the program that opens the browser (`xdg-open`, `open` or `explorer.exe`), which other users of the machine can read. That program is given the path of a small page instead, `index.html` in a new folder `board-open-<random>` of the project's tmp folder (`.agents/tmp` by default). The folder is made for you alone (mode 0700) and the page in it can be read only by you (mode 0600), so another user who can write to the tmp folder cannot put a page of their own under that name. The page sends the browser to the printed address, and the token is in it for a few seconds: the server removes the folder when the first request with the token arrives, after 15 seconds at most, and when it stops. A server that is killed instead of stopped leaves the folder behind; the next `--open` removes one older than a minute, and `vulcan project clean` removes it with the rest of the tmp folder. On Windows the mode bits are not applied: the folder takes the permissions of the project folder, so on a shared Windows machine keep the project in a folder only you can read.

Any process of your own user can read your files and reach a local port too. The token stops other web pages; it does not stop your own processes.

Any local process can stop the board: the stop request needs no token, only the `x-vulcan-board-stop` header. A web page cannot send it: the header is refused cross-origin, and the Host check refuses a page that rebinds its own name to `127.0.0.1`.

**Tested on, and not.** Linux (kernel 7.0) with Bun 1.4.4 and Chrome driven over CDP by the repository's own test helper.

The log was written by the Claude Code hooks and by `vulcan event add`.

NOT VERIFIED (it cannot run here):

- macOS and Windows (`fs.watch` and the poll fallback behave differently)
- Firefox and Safari (`EventSource`)
- logs written live by Codex, Cursor, Antigravity or pi (the log format is the same; not exercised against a running agent)

## Run an ingest server

`vulcan board ingest` runs a server that receives the events of projects over `http`, `tcp` and `udp`, from the entries of [`board.events.transports`](/references/configuration/board#board-events-transports) that ship to it, and gives out their flow numbers. It is for the one who runs the server. It is part of `@venizia/vulcan-board`, and the board page does not read its database.

The server takes one JSON file, not a project's config:

```json
{
  "data": "data",
  "http": { "port": 8787, "base": "/ingest" },
  "tcp": { "host": "0.0.0.0", "port": 8788, "certificate": "tls/cert.pem", "key": "tls/key.pem" },
  "udp": { "host": "0.0.0.0", "port": 8789, "key": "udp.key" },
  "retention": {
    "use": true,
    "maxAge": { "value": 90, "unit": "day" },
    "maxSize": { "value": 2, "unit": "gigabyte" }
  },
  "quota": { "value": 256, "unit": "megabyte" }
}
```

- `data`: the folder of the database, relative to the file. A folder made here is closed to other users. Refused: one that others can enter or read, a project's `.agents/local`, and one in a git work tree that does not ignore it.
- `http`: required, also for a server meant for `tcp` or `udp` only. `http.port`: the port. `http.base`: the path the `url` of a client ends with, such as `/ingest`, with no empty, `.` or `..` segment; default `/`.
- `tcp`: leave it out for no tcp listener. `host` and `port` are where it listens; `certificate` and `key` are PEM files, relative to the config file, and a key its group or others can read is refused. Each is a PEM file of at most 1 MiB, and a link to it is followed. `clientCa`: with it a client also shows a certificate that CA signed; the token is needed all the same. `perSource`: the connections one source may hold (an IPv4 address, or the /64 of an IPv6 one), default 8; raise it when many machines share one address.
- `udp`: leave it out for no udp listener. `host` is an IP address (`0.0.0.0`, or `::` for IPv6 and IPv4 both) and `port` where it listens. `key` is the server's Ed25519 private key, made by `ingest key new`, its path relative to the config file: a plain file, not a link, that no one else can read.
- `retention`: how long a line is kept (`maxAge`, by when it was received) and how much is kept (`maxSize`); each is `{ "value": <number>, "unit": <unit> }`, a `maxAge` unit is `millisecond`, `second`, `minute`, `hour` or `day` (at least one day), a size unit is `byte`, `kilobyte`, `megabyte`, `gigabyte` or `terabyte`; over that, the oldest lines of the projects that hold the most go first. It runs before the port opens and then once an hour. Left out, it is on with 90 days and 2 GiB; `{ "use": false }` keeps everything.
  - Kept whatever the limits: moves of flow ids, the newest work order of a project, and of each flow the line that says where it is (an open flow also its newest line). The flow numbers a server holds are kept for good too.
  - `maxSize` bounds the bytes of the lines that can be removed. What is kept and the database's indexes are not counted, so the file is larger than `maxSize`. This differs from the [`maxSize` of a project's event log](/references/commands/event/), which counts the pages of the file, indexes included. The server logs a warning when the file is more than twice `maxSize`. Only `quota` bounds how fast the kept part grows: one byte of a flow call can become about 8 bytes of database. The file on disk stays at its largest size; its space is used again.
  - A line that arrives already older than `maxAge` is answered as received and not stored, unless it is a `flow`, `queue` or move line. A line removed for size and sent again is stored again.
- `quota`: the size one token may send in one UTC day, lines and the bodies of flow calls together; over that the server answers 429 until the next day. Default 256 MiB. It is counted in memory, so a restart starts it again.

The file must be a plain file, not a link, of at most 64 KiB, that only its owner can write (`chmod 600 ingest.json`). A key the server does not know is refused; the earlier `maxAgeDays`, `maxBytes` and `quotaBytes` are refused with the key to write instead. The `token` and `key` commands are for you to run: the guards refuse them to an agent.

```bash
vulcan board ingest key new --config ingest.json                           # for udp: makes udp.key and prints the serverKey
vulcan board ingest token add --projects ACME,SHOP --config ingest.json   # prints "<id> <token>", once
vulcan board ingest serve --config ingest.json                             # prints each address; Ctrl+C or SIGTERM stops it
vulcan board ingest token list --config ingest.json
vulcan board ingest token revoke <id> --config ingest.json                 # refused from the next request on
```

- **TLS for `http` is a proxy's job.** The `http` listener is on `127.0.0.1` only, with no setting to change that. A client sends over TLS 1.3 only, so put a TLS 1.3 proxy in front that does not redirect, and limit requests per source there: every request reaches the server from the same address.
- **One token per copy of a project.** The first request of a token ties it to that copy of the project's event log; another copy gets 403. A database made again needs a new token unless `.agents/local/origin` is kept.
- **A leaked token** can send lines and flow calls for its projects up to the quota and can use up their flow numbers. Revoke it.
- **Bounds.** A request body is at most 1 MiB and has 15 seconds in all to arrive; a connection that sends nothing for 10 seconds is closed, with no answer. The server reads 64 bodies at once, 8 of one token; past that it answers 503 and the client tries again. A server writes no access log: your proxy does.

- **`tcp` speaks TLS 1.3 itself,** with no proxy. It takes 256 connections in all; the handshake and then the token have 5 seconds each, a connection lives 150 seconds at most, and a batch is a frame of 1 MiB at most, with 15 seconds to arrive once begun. A refused connection is cut a second after its answer. One token holds 8 connections; past that the answer is 503. A certificate is read at start: restart the server after you renew it. A client that resets its connection, as a shipper does when it halts on a revoked token, logs one `Socket Error … ECONNRESET` line; nothing is lost.

- **`udp` needs no TLS and no proxy.** A client knows the server by the `serverKey` that `key new` printed, in its [`.agents/local/profile.json`](/references/configuration/agent#the-personal-profile), and sends its token inside the sealed session. A source gets 5 handshakes at once and then 1 a second, the server 128 a second in all; it holds 1000 sessions, 4 of one token, each until 5 minutes of silence. What came of a long event is dropped when no further part follows, in about 10 seconds, and the client sends it again. A datagram it cannot open gets no answer. An answer longer than what asked for it goes only to the address the handshake proved; a client whose address changed proves the new one with its next handshake. A revoked token ends its sessions at their next datagram. A new key is a new `serverKey` in every client.

The flow numbers are given over `http` only.

## How a line becomes a flow

An event belongs to the flow named by its `flowId` (`VULZ-ACME-12`; an older `F-12` shows as `VULZ-<key>-12` once the project has a `project.key`). A line with no flow is in the flow called **Unsorted**, which is not a work item. The page lists it in no tab; its lines show only in **just happened**.

A pull request is in the flow named by `Flow: VULZ-ACME-12` in its body or by a flow id part of its branch name, else in Unsorted. [A flow id](/references/commands/event/commands#a-flow-id) says how the log finds it.

- `commit`: a commit on the timeline.
- `pr`: a pull request on the timeline (with `--ref merged:12` it is the merge).
- `msg-sent`, `msg-received`: a message; a received one keeps its direction (`got a message from` the sender when its ref is `from:<sender>`).
- `needs-owner`: an ask: the flow waits on you.
  - Not when the Claude Code hook raised it (its `notification` field says which prompt, whatever the title).
  - A line without that field is judged by its summary being the name of a prompt (`idle_prompt`, `permission_prompt`, `elicitation_dialog`, in any case): that is [agent plumbing](#agent-plumbing).
- `flow`: the flow's title, reason, steps and stated state (the heading of the flow). See [The title of a flow](#the-title-of-a-flow).
- `decision` (`approve`, `park`, `reject`): your answer on a flow with no stated state. On a flow, state the answer with `vulcan flow set`.
- `session-start`: the agents pane: working. Also [agent plumbing](#agent-plumbing). A `tool-tick` line written by an earlier release is read the same way until the log's age limit removes it; a `session-stop` line makes the agent idle in the agents pane.
- `subagent-start`, `subagent-stop`: [agent plumbing](#agent-plumbing).

From GitHub: each pull request (including one closed without a merge), each finished check (pass or fail), each submitted review (changes requested counts as fail, every other state as pass), and the merge. One call per repository asks for the newest 30 pull requests; the note on stderr says how many of them changed since `--since`.

From GitLab (`board: { provider: { type: 'gitlab' } }`):

- each merge request
- each approval
- each finished job of a pipeline (pass or fail)
- the merge or the close
- each commit of the default branch

A pipeline belongs to the merge request whose source branch is its ref, or whose ref is `refs/merge-requests/<iid>/head`. One on another branch, such as the default branch, belongs to no flow and is listed under Unsorted. A commit joins the flow named by a `Flow: <id>` line in its message.

The lines come from `glab api` with GET only. `glab` must be installed and logged in to the host (`glab auth login --hostname <host>`), otherwise GitLab is skipped with a note and the board is built from the event log alone. At most 30 merge requests, 30 pipelines and 30 commits are asked for, and the jobs of the finished pipelines among the first 10 listed, which can be fewer than 10. An approval has no time of its own in GitLab, so it is shown at the time of the merge, the close, or the last update of the merge request.

### The state of a flow

A flow shows the state someone stated with [`vulcan flow set`](/references/commands/flow): **Needs you** (`ask`), **Doing**, **Waiting**, **To do**, **Done** or **Dropped**, with who stated it and how long ago. No other line changes it.

A dropped flow is left out until the state filter asks for it. The done group keeps the last seven days.

The **holder** is you while it asks; otherwise who stated `doing` last, else who stated the state. Of the lines older than the days shown only the two named under `--since` are read, so:

- a `doing` stated before them is not seen
- the line shown for a question may be a later one that repeats it (its time and author are those of the statement)

While projects that share one log run different releases, a step or an order number an earlier release left out of its newest line may be missing from the page: upgrade them together.

A flow with no stated state is read from its lines, and the page says the state is a guess:

- **Needs you**: The last ask has no later decision and no later progress (a commit, a pull request, a fix, a merge, a `deploy` line or a handoff). A message does not answer it, but a later line with status done or parked does.
- **Waiting**: The newest CI run or review failed and no fix, commit, merge, or line with status done follows it; the last decision was `park` and no progress line came after it; the last line has status parked, failed, or blocked. Any one case alone is enough.
- **Dropped**: The last decision was `reject` while no progress line came after it, or the last line has status dropped.
- **Done**: The pull request was merged, a `deploy` line was written, or a line was given status done. Work after it (a commit, a fix, a pull request) reopens the flow, but a pull request line that says it was closed does not.
- **Doing**: Anything else.

Its holder is you while it needs you; otherwise the actor of the last piece of work, or the named recipient of a later message (`--ref to:name`). The current step is the first one still open, such as `3: test (2/7)`: its number, its text and its place among the steps. Steps and checks show their numbers, which [`flow set`](/references/commands/flow) uses.

### The title of a flow

The heading of a flow is its title, from the newest `flow` line of that flow (`vulcan flow set VULZ-ACME-12 --title "..." --why "..."`, see [Name a flow](/references/commands/event/commands#name-a-flow)). A `flow` line that states no state changes neither the state, the holder nor the last line, so renaming a merged flow leaves it Done. A `flow` line that leaves out the reason or the next step keeps the one stated before it.

Messages, commits and the rest are lines of the pane, not headings. A flow with no `flow` line keeps the heading it had before, the words of its pull request or of its first line. The title is written in the language of the owner; the page does not translate it.

### The detail panel

Pick a flow and its detail opens in a panel on the right; the cross or `Esc` closes it, and `c` copies its code. From the top it shows:

- the title, and the holder with its face, harness, model and role
- **Overview**: the code and tracker id, the state with who stated it and the current step, the holder, the people, the due day (red two days away or sooner), when it started, the latest line, the last update and the number of updates
- **What it is**: the context of the newest `flow` line, its **Why**, **Next** and apps
- the **Steps** and **Acceptance checks** lists with their counts
- what the flow waits for
- its pull requests with their checks, and its deploys
- **Tokens**: read, the share from the cache, written and thinking, in total and by agent and model; **API fields** shows the raw counts
- **Milestones**: when the flow was opened, decided, merged or deployed, newest first
- **All events**, behind a button: every line of the flow with the time, the actor, who it went to or came from, and what was done
- **Commands**: `vulcan flow set <id> done`, `waiting` or `dropped`, each copied by a click

A flow with only `flow` lines and no stated state shows **No work logged yet**, and its steps cell says **No work yet**. Where a line came from is shown only when it changes how to read it (an estimated time, GitHub, GitLab).

### Agent plumbing

Session starts and stops, subagent starts and stops and a prompt the harness waits on are not work. The page leaves them out of the flows, the agents and the counts, and they never move a flow. An idle prompt does not make a flow wait for you. A `needs-owner` line that someone wrote with a question stays visible, and still makes the flow wait for you.

## What the page shows

One line at the top, then the agents on the left and the work on the right, with the detail of the open flow beside it. The page is built on ARDOR and React and still ships as one HTML file that opens from `file://`.

- **The top line**: the project name, the counts (agents, running, needs you, items), a search box (`/`), and the switches for notify, language and the keys.
- **Agents**: one row each with its face, state, what it does now, its tokens and its pending messages, open pull requests and events today. A click narrows the work, **needs you** and **just happened** to that agent; the **Agents** heading shows everyone again.
- **Needs you**: each question waiting on you, and each open pull request whose checks passed, with a button that copies its `gh pr merge` command.
- **The work** in four tabs: **running** (doing and needs you), **paused** (waiting), **todo**, and **done** (done in the last week, and dropped). One row per flow: code, title, agent, steps, tokens, age and PR with CI. The flows that need you come first, then the latest update.
- **Just happened**: the newest merges, releases, messages, commits, pull requests and decisions.

The panes have fixed sizes.

The page has English and Vietnamese, and follows the light or dark setting of the system, and its keys are:

- `/` to search
- `j` and `k` to open the next or previous flow
- `c` to copy the code of the open flow
- `Esc` to close
- `?` for the list

The page is read-only: it sends nothing and saves nothing but your language, tab, folded agents and notify switch in the browser, under keys that carry the project name. It holds no network call, so it works offline. The data is inside the file: labels and short titles, never message text.

**Stale.** A work item that is being done (or, with no stated state, is waiting on a failed check), has a step still open and has had no line for two hours shows its age in red with a `!`. Any line of the flow counts, a `flow` line that ticks a step included; agent plumbing does not.

## Names, logo and faces

The page carries nothing of any organisation. Set what it says in `.configs/vulcan.config.mts`, then run `vulcan project sync` (the command reads the manifest):

```ts
export default {
  board: {
    page: {
      owner: 'Ana',
      title: 'Acme Shop Board',
      logo: '.configs/board-logo.svg',
      agents: {
        api: 'flame',
        web: { shape: 'ember' },
        'pnt-api-1': { lane: 'api' },
      },
    },
  },
};
```

- `owner`: Who an ask waits on: the flow's holder while it needs you. Default: `git config user.name` of the project, else `Owner`.
- `title`: The name in the page header and the tab. Default: `<project name> Board`.
- `logo`: A path inside the project to an `.svg` file, shown next to the title.
  - A path that is absolute, has a `..` segment or does not end in `.svg` is refused, and so is a file that, with links resolved, lies outside the project.
  - It is put in an `img`, so it runs no script.
  - Up to 100 KB.
  - Draw it in a colour that reads on a light and on a dark page.
  - Default: none.
- `hostname`: The name in the address of `vulcan board serve`. It must be lowercase and end in `.localhost`: a browser resolves such a name to your own machine by itself, while a name that reaches `127.0.0.1` through DNS or a hosts file is what a DNS-rebinding page uses, so it is refused. Default: `vulz-board.venizia.ai.localhost`.
- `agents`: The agents of the board by name. A value is a face (`bun`, `flame`, `ember`, `rock` or `banana`), or `{ shape?, lane?, role? }` (`role` is free text, up to 60 characters, for the row). The listed names come first; `lane` says whom a helper works under. Default: every agent shows with `bun`; the owner is a person.

**Sessions with no name.** A session whose actor is `claude:` or `antigravity:` and the start of its id (a child agent of Antigravity has an id of its own), or `unknown`, has no name of its own and is no agent: it has no row on the agents pane and is not counted, and its lines stay in their flows. Name a session (`/rename`, `--name` or `VULCAN_ACTOR`) to see it; a name that starts with `claude:` is reserved for unnamed sessions and is read as no name.

**The roster.** Every agent that wrote a line, or that has a session, has a row. `agents` never hides one: the names it lists come first, in the order given, then the rest by name.

**Lanes.** `'pnt-api-1': { lane: 'api' }` marks `pnt-api-1` as working under `api`: its row says "under api". It keeps its own row, its own lines and its own flows. A `lane` must name a key of `agents` that has no `lane` of its own; a chain or a cycle fails the config and names the key. The face is optional (`{ lane: 'api' }`).

**Not replied yet.** The **pending** count on an agent's row: the messages sent to it after the last one it sent, each counted once. It is not the count of every message it ever got, and it does not mean a message was lost.

**Working or idle.** An agent is working when its newest line is less than half an hour old, and either its record says working or it holds a flow that is being done. That newest line can be a session start, a message it sent or got, a flow line, a commit, a pull request, a usage line or a subagent that started or finished. Otherwise the agent is idle. A `session-stop` line sets the record to idle, and a later line of work sets it to working again.

Two states come before working and idle:

1. blocked, when it holds a flow with no stated state that is waiting and not closed
2. needs you, when a flow asks the owner and the agent stated that, or, with no statement, the agent is the last actor on it other than the owner.

The row says the state and what that newest line was. The hooks do not log a turn that ends or a tool that is used, so a session that works for more than half an hour without any line, a subagent that runs longer than that included, shows as idle.

Each agent also has a solid colour, taken from a hash of its name out of a fixed palette of six, so it is the same on every load. Its mascot is that colour with a thick outline:

- at work it digs with a hoe,
- waiting on you it waves under a "?" bubble,
- idle it sleeps in grey,
- stuck it sweats.

The motion is plain CSS and stops for `prefers-reduced-motion`. A logo or a name the page cannot use is left out, with a note on stderr.

## Limits of this version

- Request, design, release and handover stages and the releases tab have no source in the log: the Release tab is not shown, and those stages stay empty.
- GitHub gives the newest run of each check, so CI attempts that were overwritten are not counted.
- GitLab shows a pipeline's jobs only for the finished pipelines among the first 10 listed, so it can be fewer than 10; each other pipeline is one line.
- The page is written in English and Vietnamese only.

## See also

- [vulcan event](/references/commands/event/): the log the board is made of
- [The .agents folder](/guides/core-concepts/the-agents-folder): where the page is written and when it goes (`reports/` is kept until you delete it)
- [vulcan project clean](/references/commands/clean): `--reports` removes it
