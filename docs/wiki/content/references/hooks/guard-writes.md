---
title: guard-writes
description: What the guard-writes hook asks about (deploys, database writes, data-changing requests), how to write a command line it can read, and what it does not see.
---

# guard-writes

`guard-writes` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It reads each Bash command before it runs and asks you first when the command is a deploy, a database write or a request that changes data (rules `V-W01-001` and `V-W01-002`). It asks, and another guard of the same process can deny the same call: a deny wins.

An ask becomes a denial in four cases:

- The project sets `guard.asks: 'deny'`.
- `VULCAN_GUARD_ASKS=deny` is in the launch environment.
- The local manifest is unreadable, or missing in a project that has a config.
- The agent cannot ask (Codex and Cursor).

[guard-outside](/references/hooks/#guard-outside) holds the reasons and what a project's own settings can change.

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n\nThe rules reject \"it is only dev\", \"it is only a test row\" and \"it is reversible\".\nProduce the script, the SQL or the manifest and hand it over instead of running it."}}
```

A command that is safe passes: the process prints `{"decision":"allow"}` (an empty output is a failure for every agent), and the Claude Code wrapper turns it into silence. A shell fed by something the line does not show asks too (`curl <url> | bash`, `bash <(curl <url>)`). Input the hook cannot read (not JSON, or no command in it) asks, or is denied where asks are held. The reason of a decision lists the first 20 findings and counts the rest.

## What asks

| Category | Rule | Examples |
|---|---|---|
| Cluster deploy | `V-W01-002` | `kubectl apply`, `kubectl delete`, `docker compose up`, `helm upgrade`, `./kc apply` |
| Infrastructure and cloud CLI | `V-W01-002` | `terraform apply`, `aws lambda invoke`, `gcloud storage rm`, `vercel deploy` |
| Database migration | `V-W01-001` | `db:migrate`, `drizzle-kit push`, `prisma migrate deploy`, `make db-migrate` |
| SQL write | `V-W01-001` | `psql -c "DROP TABLE a"`, `mysql -e"DELETE FROM t"`, `sqlite3 app.db < q.sql` |
| SQL client with no SQL on the line | `V-W01-001` | `psql`, `mysql` or `mariadb` that reads its SQL from a pipe, a file or the terminal |
| Redis write | `V-W01-001` | `redis-cli SET key value`, `redis-cli` with no command |
| Request that changes data | `V-W01-001` | `curl -X POST`, `curl -d`, `curl -T`, `http POST`, `xh PUT`, `wget --post-data` |

The table of programs is the code's: the lists here are examples, not every verb.

## Programs it knows

| Group | For example |
|---|---|
| Deploy | `kubectl`, `docker compose`, `helm`, `helmfile`, `argocd`, `oc`, `./kc` |
| Infrastructure | `terraform`, `tofu`, `pulumi`, `ansible-playbook`, `cdk` |
| Hosting | `wrangler`, `fly`, `vercel`, `netlify` |
| Cloud | `aws`, `gcloud`, `gsutil`, `az` |
| Database | `redis-cli`, `dropdb`, `pg_restore`, `sqlite3`, `supabase db` |
| Migration | `alembic`, `flyway`, `knex`, `typeorm`, `goose`, `dbmate`, `drizzle-kit`, `prisma`, `manage.py migrate` |
| HTTP writers | `curl`, `wget --post-data`, `http`, `xh` |

Reads pass: `kubectl get`, `kubectl rollout status` and `kubectl rollout history` ask nothing. A plain `psql -c "SELECT ..."` passes too, except a `SELECT` of a function that changes state (`pg_terminate_backend`, `pg_cancel_backend`, `setval`, `nextval`, `lo_unlink`, `pg_drop_replication_slot`, `pg_reload_conf`) or a line with a file command (`\i`) or a `$` or backtick in the SQL. `VACUUM`, `REINDEX`, `CLUSTER`, `LOCK` and `REFRESH MATERIALIZED VIEW` ask; `ANALYZE` and `SET` pass. Some writes are named, so you are not surprised: `docker push`, `aws sqs send-message`, `aws iam attach-*-policy`, `aws ssm send-command`, `gcloud compute instances stop`, `az vm stop`, `gsutil rm`, `gsutil cp` and `kubectl exec`.

## What else it checks

Further checks run in `guard-writes`, each under `V-W00-001`. They ask about a line that hides what runs, or deny it where asks are held:

- A line that writes into `.git` asks, because git runs a hook from there on a later command.
- A line that defines an alias asks, unless every command in its value only reads.
- A line asks when the word that says what runs comes from somewhere else: `bun $V`, or `xargs` and `parallel` giving `bun`, `node`, a shell or `git` its script.
- A script the line writes and runs by its own name is read. A copy, a filter or a rename of it asks.
- A download written to disk and then run by a command that is not a plain reader asks.
- `BASH_ENV` or `ZDOTDIR` set on any line asks. `ENV` or `HOME` asks on a line that starts a shell, and so does a shell given `--rcfile` or `--init-file`.

A heredoc of a commit message is data; a heredoc fed to a shell (`bash <<EOF`) is a script and is read. `VULCAN_GUARDS=off` does not switch off these checks, or any other check of `guard-writes`.

## How to write a line the guard reads

Four habits keep a command readable and quiet:

- **Put an inert word first.** `--help` and `--dry-run` make a call of `kubectl`, `helm`, `docker compose`, `curl`, `drizzle-kit` and `prisma` harmless; other tools have words of their own (`--check` for `ansible-playbook`, `--plan` for `manage.py`), and `-h` is not one for a database tool, `redis-cli`, `http` or `xh`. Put the word first or after a plain word: `kubectl apply -f x.yaml --field-manager --dry-run=client` still asks, because `--dry-run` may be the value of `--field-manager`. Naming it twice (`--dry-run --dry-run=none`) asks too, since the last value wins.
- **Write a shell script in single quotes.** `bash -c "until [ -s $f ]; do sleep 15; done"` asks, because `$f` may hold `; git push` once expanded. Write `bash -c 'until [ -s "$1" ]; do sleep 15; done' _ "$f"`.
- **Keep the text of a message on a plain line.** A plain line is literal words, quoted text, `;`, `&&`, `||`, `|`, comments and output sent to `/dev/null`. Every command on it must be a reader (`cat`, `grep`, `ls`, `rg` with short options, and the like) or a listed form of `git` or `gh`, with no assignment or wrapper before it. Then `rg -n "kubectl apply" docs/` and a commit message that quotes a deploy pass.
- **Put a long body in a file.** `gh pr create --body-file <file>` is never read as a command, so the body can quote a deploy command on any line. An inline `--body` is data only on a plain line; on a line with a redirect, a `make`, an assignment before the command, or a `$` or backtick in the quotes, its words are read as a command, and the line asks if they match a check. A `vulcan flow` or `vulcan event` note is data only when that call is the whole line.

A command of the table run by `xargs` or `parallel`, and `rg --pre` or `--hostname-bin`, ask: the line does not show what the program is given.

The full reading rules are in the knowledge bundle of the repository.

## Your own commands

The built-in list knows `kubectl`, `docker compose`, `db:migrate` and the others, and nothing about how a project names its own deploy and migrate commands. A project lists them in `.configs/vulcan.config.mts`:

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  guard: {
    writes: {
      commands: [
        { rule: 'V-W01-001', what: 'running a migration', pattern: '\\bbun run migrate:' },
        { rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' },
      ],
    },
  },
});
```

Run `vulcan project sync`. The hook reads the list from `.agents/local/vulcan.manifest.json`, which has a `guard` block only when the config has one, so the hook needs no config loader. A command that matches asks, with the rule you named and `<what> (this project's pattern)` in the text.

| Field | Meaning | Default |
|---|---|---|
| `rule` | `V-W01-001` or `V-W01-002` | Required |
| `what` | Up to 120 characters | Required |
| `pattern` | A JavaScript regular expression, up to 500 characters | Required |
| `ignoreCase` | `true` makes the pattern case-insensitive | `false` |

An entry has these fields and no others. A config with a pattern that does not compile fails when it is read, and `vulcan project doctor` prints one note per entry. A pattern runs on what each simple command runs, so it is found inside `cd services/api && make deploy-develop-x`, `(cd x; make deploy-y)`, `bash -c "make deploy-y"`, `sudo make deploy-y` and `echo $(make deploy-y)`. Text that is only data does not match: `echo "make deploy-x"`, `rg 'make deploy-' docs`, `git commit -m "make deploy-x"`. `--help` and `--dry-run` do not make a command that matches your pattern pass, and a command that builds its name at run time is not seen.

A pattern also sees the request of `gh api`, `gh secret` and `gh variable`, so a project can ask before an agent writes a secret, an environment or a ruleset: `gh secret set X`, or `gh api -X PUT repos/o/r/rulesets`. The arguments of `gh pr`, `gh issue` and `gh release` stay data. `gh` turns `-f`, `-F`, `--field`, `--raw-field` and `--input` into a POST, so a pattern for a write checks those flags as well as `-X POST`.

## A second layer in Claude Code

A project that uses Claude Code can add Claude Code's own permission rules, which do not depend on VULCAN's guards. Put them in the same `.configs/vulcan.config.mts`:

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    claude: {
      settings: {
        permissions: { ask: ['Bash(make deploy-*)', 'Bash(bun run migrate*)', 'Bash(git push *)'] },
      },
    },
  },
});
```

`vulcan project sync` merges it into `.claude/settings.json`, and Claude Code then asks for those commands even when a broader allow rule covers them. Spell the migrate pattern `Bash(bun run migrate*)`: `Bash(bun run migrate:*)` does not match `bun run migrate:up`, because the `:*` form is a prefix at a word boundary. This is Claude Code only; the `guard.writes.commands` patterns reach every agent that runs the guards ([Which agents run them](/guides/core-concepts/hooks-and-guards#which-agents-run-them)).

## What it does not see

These are limits of the guard, not of your command. The guard is a guard against drift, not a sandbox ([What the guards do not stop](/references/hooks/#what-the-guards-do-not-stop)).

- A script is not opened: `bun x.ts`, `node x.js`, `bash deploy.sh`, `./deploy.sh`, `source x` and `bun run <name>`.
- The code of `-e` or `-c` given to `node`, `bun` or `python` is not read.
- A `make` target and a deno task are not read inside.
- `npx`, `bunx` and `uv run` are read past to the program they run, so the table applies to that program; what the package does inside is not read.
- A program that comes from a variable, a substitution, a glob or a brace pattern is not seen: `$k apply`, `kube*l apply`.
- A shell function, and an alias set in an earlier call or in a file the line sources, are not seen.
- A part of the line the parser cannot read (an unclosed quote, a line over its budget) is not read by `guard-writes`, but `guard-git` and `guard-outside` deny such a line.
- A download in one tool call and the run in the next are two separate lines.
- A fetch done by code (`python -c`, `bun -e`), `deno run <url>`, `uvx` and `pipx run` are not seen.
