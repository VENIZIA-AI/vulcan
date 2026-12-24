---
title: guard-writes
description: What the guard-writes hook asks about (deploys, database writes, data-changing requests), how to write a line it reads, and what it does not see.
---

# guard-writes

`guard-writes` runs inside the `guard` hook ([Hooks](/references/hooks/)). It asks before Bash commands that deploy, write to a database, or send data-changing requests (`V-W01-001`, `V-W01-002`). Safe commands return `{"decision":"allow"}` (which the Claude Code wrapper converts to silence). Reasons list the first 20 findings and count the rest.

For when asks become denials, see [Settings that hold for every guard](/references/hooks/#settings-that-hold-for-every-guard). `VULCAN_GUARDS=off` never disables `guard-writes`.

## What asks

| Category | Rule | Examples |
|---|---|---|
| Cluster deploy | `V-W01-002` | `kubectl apply`, `kubectl delete`, `docker compose up`, `helm upgrade`, `./kc apply` |
| Infrastructure and cloud CLI | `V-W01-002` | `terraform apply`, `aws lambda invoke`, `gcloud storage rm`, `vercel deploy` |
| Database migration | `V-W01-001` | `db:migrate`, `drizzle-kit push`, `prisma migrate deploy`, `make db-migrate` |
| SQL write | `V-W01-001` | `psql -c "DROP TABLE a"`, `mysql -e"DELETE FROM t"`, `sqlite3 app.db < q.sql` |
| SQL client without inline SQL | `V-W01-001` | `psql`, `mysql`, or `mariadb` reading from pipe, file, or terminal |
| Redis write | `V-W01-001` | `redis-cli SET key value`, bare `redis-cli` |
| Data-changing HTTP request | `V-W01-001` | `curl -X POST`, `curl -d`, `curl -T`, `http POST`, `xh PUT`, `wget --post-data` |

Unreadable hook input (invalid JSON or missing command) asks, or denies if asks are held.

## Programs it knows

| Group | Examples |
|---|---|
| Deploy | `kubectl`, `docker compose`, `helm`, `helmfile`, `argocd`, `oc`, `./kc` |
| Infrastructure | `terraform`, `tofu`, `pulumi`, `ansible-playbook`, `cdk` |
| Hosting | `wrangler`, `fly`, `vercel`, `netlify` |
| Cloud | `aws`, `gcloud`, `gsutil`, `az` |
| Database | `redis-cli`, `dropdb`, `pg_restore`, `sqlite3`, `supabase db` |
| Migration | `alembic`, `flyway`, `knex`, `typeorm`, `goose`, `dbmate`, `drizzle-kit`, `prisma`, `manage.py migrate` |
| HTTP writers | `curl`, `wget --post-data`, `http`, `xh` |

Reads pass: `kubectl get`, `kubectl rollout status`, and `kubectl rollout history`. A plain `psql -c "SELECT ..."` passes unless it calls state-changing functions (`pg_terminate_backend`, `pg_cancel_backend`, `setval`, `nextval`, `lo_unlink`, `pg_drop_replication_slot`, `pg_reload_conf`), uses `\i`, or contains `$` or backticks. `VACUUM`, `REINDEX`, `CLUSTER`, `LOCK`, and `REFRESH MATERIALIZED VIEW` ask; `ANALYZE` and `SET` pass. Named writes that ask include `docker push`, `aws sqs send-message`, `aws iam attach-*-policy`, `aws ssm send-command`, `gcloud compute instances stop`, `az vm stop`, `gsutil rm`, `gsutil cp`, and `kubectl exec`.

## What else it checks

These checks run under `V-W00-001` and ask when a command hides what executes:

- Writes into `.git` (hooks run on later git commands).
- Alias definitions, unless every command in the alias only reads.
- Dynamic execution words: `bun $V`, or `xargs`/`parallel` passing scripts to `bun`, `node`, a shell, or `git`.
- Scripts written and executed on the same line are read; copying, filtering, or renaming them asks.
- Downloads written to disk and run by anything other than a plain reader.
- `BASH_ENV`, `ZDOTDIR`, `BASH_ALIASES`, `aliases[...]`, `galiases[...]`, or `saliases[...]` on any line; `ENV`, `HOME`, `--rcfile`, or `--init-file` when starting a shell.

Commit-message heredocs are data; heredocs fed to a shell (`bash <<EOF`) are read as scripts.

## How to write a line the guard reads

- **Put inert flags first.** `--help` and `--dry-run` exempt `kubectl`, `helm`, `docker compose`, `curl`, `drizzle-kit`, and `prisma` (`--check` for `ansible-playbook`, `--plan` for `manage.py`). `-h` is not inert for database tools, `redis-cli`, `http`, or `xh`. Avoid placing `--dry-run` after a flag that might consume it or repeating it (`--dry-run --dry-run=none`).
- **Single-quote shell scripts.** Write `bash -c 'until [ -s "$1" ]; do sleep 15; done' _ "$f"`, not double quotes containing `$f`.
- **Keep message text on a plain line.** Use literal words, quotes, `;`, `&&`, `||`, `|`, comments, and redirects to `/dev/null` with readers (`cat`, `grep`, `ls`, `rg` with short options) or listed `git`/`gh` forms, with no prefix assignments or wrappers.
- **Put long bodies in files.** `gh pr create --body-file <file>` is never parsed as commands. Inline `--body` is treated as data only on a plain line without redirects, `make`, prefix assignments, `$`, or backticks. `vulcan flow` and `vulcan event` notes are data only when alone on the line.

Table commands launched via `xargs` or `parallel`, plus `rg --pre` and `rg --hostname-bin`, ask because their inputs are hidden.

## Your own commands

Add project-specific deploy and migrate patterns in `.configs/vulcan.config.mts`, then run `vulcan project sync`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  guard: {
    writes: {
      commands: [
        { rule: 'V-W01-001', what: 'running a migration', pattern: '\\bbun run migrate:' },
        { rule: 'V-W01-002', what: 'deploying', pattern: '\\bmake deploy-' },
      ],
    },
  },
} satisfies VulcanConfigType;
```

| Field | Meaning | Default |
|---|---|---|
| `rule` | `'V-W01-001'` or `'V-W01-002'` | Required |
| `what` | Short label shown when asking (up to 120 chars) | Required |
| `pattern` | JavaScript regex matched against each simple command (up to 500 chars) | Required |
| `ignoreCase` | Case-insensitive matching when `true` | `false` |

No other fields are accepted. Invalid regexes fail config loading; `vulcan project doctor` lists each entry. Patterns run against executable commands (including inside `cd &&`, subshells, `bash -c`, `sudo`, and `$(...)`), not data strings (`echo`, `rg`, `git commit -m`). `--help` and `--dry-run` do not bypass custom patterns.

Patterns also inspect `gh api`, `gh secret`, and `gh variable` requests (not `gh pr`, `gh issue`, or `gh release`). Because `gh` treats `-f`, `-F`, `--field`, `--raw-field`, and `--input` as `POST`, include those flags alongside `-X POST` in write patterns.

## A second layer in Claude Code

Claude Code projects can add native permission prompts under `agent.claude.settings.permissions.ask`:

```ts
import type { VulcanConfigType } from '@venizia/vulcan';

export default {
  agent: {
    claude: {
      settings: {
        permissions: { ask: ['Bash(make deploy-*)', 'Bash(bun run migrate*)', 'Bash(git push *)'] },
      },
    },
  },
} satisfies VulcanConfigType;
```

Use `Bash(bun run migrate*)`, not `Bash(bun run migrate:*)`: `:*` matches only at a word boundary and misses `bun run migrate:up`. Native rules apply to Claude Code only; `guard.writes.commands` covers every guarded agent.

## What it does not see

These are parser limits, not a sandbox ([What the guards do not stop](/references/hooks/what-the-guards-do-not-stop)):

- Script contents: `bun x.ts`, `node x.js`, `bash deploy.sh`, `./deploy.sh`, `source x`, `bun run <name>`.
- Inline code: `-e` or `-c` passed to `node`, `bun`, or `python`.
- `make` targets and `deno` tasks.
- Package internals run by `npx`, `bunx`, or `uv run` (the launcher target itself is checked).
- Dynamic program names: `$k apply`, `kube*l apply`.
- Shell functions and aliases defined in an earlier call or sourced file.
- Unreadable line segments (unclosed quotes, over-budget lines) - `guard-writes` skips them, while `guard-git` and `guard-outside` deny them.
- Download in one tool call, execute in the next.
- Fetches inside code (`python -c`, `bun -e`), `deno run <url>`, `uvx`, and `pipx run`.
