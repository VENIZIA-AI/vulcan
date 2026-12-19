---
title: guard-writes
description: What the guard-writes hook asks about (deploys, database writes, data-changing requests), what it does not see, and how to write a command line it can read.
---

# guard-writes

`guard-writes` is one of the three guards of the `guard` hook ([Hooks](/references/hooks/)). It reads each Bash command before it runs and asks you first when the command is a deploy, a database write or a request that changes data (rules `V-W01-001` and `V-W01-002`). It only asks; another guard of the same process can deny the same call, and a deny wins.

```text
$ echo '{"tool_name":"Bash","tool_input":{"command":"kubectl apply -f deploy.yaml"}}' | bun node_modules/@venizia/vulcan/base/hooks/guard.ts claude
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"This command looks like an action the base rules reserve for a human:\n  - V-W01-002: deploying or hot-applying to a cluster\n\nThe rules reject \"it is only dev\", \"it is only a test row\" and \"it is reversible\".\nProduce the script, the SQL or the manifest and hand it over instead of running it."}}
```

A command that is safe passes: the process prints `{"decision":"allow"}` (an empty output is a failure for every agent), and the Claude Code wrapper turns it into silence. A shell fed by something the line does not show asks too (`curl <url> | bash`, `bash <(curl <url>)`). Input the hook cannot read (not JSON, or no command in it) asks; the reason lists the first 20 findings and counts the rest.

## What asks

| Category | Rule | Examples |
|---|---|---|
| Cluster deploy | `V-W01-002` | `kubectl apply`, `kubectl delete`, `docker compose up`, `helm upgrade`, `./kc apply` |
| Infrastructure and cloud CLI | `V-W01-002` | `terraform apply`, `aws lambda invoke`, `gcloud storage rm`, `vercel deploy` |
| Database migration | `V-W01-001` | `db:migrate`, `drizzle-kit push`, `prisma migrate deploy`, `make db-migrate` |
| SQL write | `V-W01-001` | `psql -c "DELETE ..."`, `mysql -e "UPDATE ..."`, `sqlite3`, a `mongosh` write method |
| SQL client with no SQL on the line | `V-W01-001` | `psql`, `mysql` or `mariadb` that reads its SQL from a pipe, a file or the terminal |
| Redis write | `V-W01-001` | `redis-cli SET x 1`, `redis-cli` with no command |
| Request that changes data | `V-W01-001` | `curl -X POST`, `curl -d`, `curl -T`, `http POST`, `xh PUT`, `wget --post-data` |

## Other tools in the table

| Group | Programs |
|---|---|
| Deploy | `kubectl`, `docker compose`, `docker-compose`, `helm`, `helmfile`, `argocd`, `oc`, `./kc` |
| Infrastructure | `terraform`, `tofu`, `pulumi`, `ansible-playbook`, `cdk` |
| Hosting | `wrangler`, `fly`, `vercel`, `netlify` |
| Cloud | `aws`, `gcloud`, `gsutil`, `az` |
| Database | `redis-cli`, `dropdb`, `pg_restore`, `sqlite3`, `supabase db`, `rails db:` |
| Migration | `alembic`, `flyway`, `knex`, `typeorm`, `goose`, `dbmate`, `drizzle-kit`, `prisma`, `manage.py migrate` |
| HTTP writers | `curl`, `wget --post-data`, `httpie`, `xh` |

Reads of these tools pass: `kubectl get`, `kubectl rollout status`, `kubectl rollout history` and `psql -c "SELECT ..."` ask nothing. Some writes are named, so you are not surprised: `docker push`, `aws sqs send-message`, `aws iam attach-*-policy`, `aws ssm send-command`, `gcloud compute instances stop`, `az vm stop`, `gsutil rm`, `gsutil cp`, `kubectl exec` and a `SELECT` of a function that changes state (`pg_terminate_backend`, `setval`, `nextval`). `VACUUM`, `REINDEX`, `CLUSTER` and `LOCK` ask; `ANALYZE` and `SET` pass.

## What it does not see

These are limits of the guard, not of your command:

- A script is not opened: `bun x.ts`, `node x.js`, `bash deploy.sh`, `./deploy.sh`, `source x` and `bun run <name>`.
- The code of `-e` or `-c` given to `node`, `bun` or `python` is not read.
- A `make` target, a deno task and a package run by `npx` or `bunx` are not read inside.
- A program that comes from a variable, a substitution, a glob or a brace pattern is not seen: `$k apply`, `kube*l apply`.
- A shell function, and an alias set in an earlier call or in a file the line sources, are not seen.
- A here-string fed to a shell (`bash <<< "..."`) is not read.
- A part of the line the parser cannot read (an unclosed quote, a line over its budget) is not read; the patterns still run on the text it did read.
- A download in one tool call and the run in the next are two separate lines.
- A fetch done by code (`python -c`, `bun -e`), `deno run <url>`, `uvx` and `pipx run` are not seen.
- `npx`, `bunx` and `uv run` are read past to the program they run, so the table applies to that program.

The guard is a guard against drift, not a sandbox ([What the guards do not stop](/references/hooks/#what-the-guards-are-and-are-not)).

## How to write a line the guard reads

Four habits keep a command readable and quiet:

- **Put an inert word first.** `--help`, `-h`, `--dry-run`, `--check` and `--plan` make a call harmless, but only first or after a plain word: `kubectl apply -f x.yaml --field-manager --dry-run=client` still asks, because `--dry-run` may be the value of `--field-manager`. Naming it twice (`--dry-run --dry-run=none`) asks too, since the last value wins.
- **Write a shell script in single quotes.** `bash -c "until [ -s $f ]; do sleep 15; done"` asks, because `$f` may hold `; git push` once expanded. Write `bash -c 'until [ -s "$1" ]; do sleep 15; done' _ "$f"`.
- **Keep the text of a message on a plain line.** A plain line is literal words, quoted text, `;`, `&&`, `||`, `|`, comments and output sent to `/dev/null`. Then `rg -n "kubectl apply" docs/` and a commit message that quotes a deploy pass.
- **Put `gh pr create` on a line of its own.** Give a body that quotes a deploy command from a file with `--body-file`, with no redirect, no `make`, no assignment before it and no `$` or backtick in the quotes. On any other line the words of the body are read as a command, and the line asks.

A command of the table run by `xargs` or `parallel`, and `rg --pre` or `--hostname-bin`, ask: the line does not show what the program is given.

The full reading rules are in the knowledge bundle of the repository.

## Your own commands

The built-in list knows `kubectl`, `docker compose`, `db:migrate` and the others, and nothing about how a project names its own deploy and migrate commands. A project lists them in the config:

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

Run `vulcan project sync`. The hook reads the list from `.agents/local/vulcan.manifest.json`, so it needs no config loader. A command that matches asks, with the rule you named and `<what> (this project's pattern)` in the text.

| Field | Meaning |
|---|---|
| `rule` | `V-W01-001` or `V-W01-002` |
| `what` | Up to 120 characters |
| `pattern` | A JavaScript regular expression, up to 500 characters, case-sensitive |
| `ignoreCase` | `true` makes the pattern case-insensitive |

A config with a pattern that does not compile fails when it is read, and `vulcan project doctor` prints one note per entry. A pattern runs on what each simple command runs, so it is found inside `cd services/api && make deploy-develop-x`, `(cd x; make deploy-y)`, `bash -c "make deploy-y"`, `sudo make deploy-y` and `echo $(make deploy-y)`. Text that is only data does not match: `echo "make deploy-x"`, `rg 'make deploy-' docs`, `git commit -m "make deploy-x"`. A command that builds its name at run time is not seen.

A pattern also sees the request of `gh api`, `gh secret` and `gh variable`, so a project can ask before an agent writes a secret, an environment or a ruleset: `gh secret set X`, or `gh api -X PUT repos/o/r/rulesets`. The arguments of `gh pr`, `gh issue` and `gh release` stay data. `gh` turns `-f`, `-F`, `--field`, `--raw-field` and `--input` into a POST, so a pattern for a write checks those flags as well as `-X POST`.

## A second layer in Claude Code

A project that uses Claude Code can add Claude Code's own permission rules, which do not depend on VULCAN's guards:

```ts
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

`vulcan project sync` merges it into `.claude/settings.json`, and Claude Code then asks for those commands even when a broader allow rule covers them. Spell the migrate pattern `Bash(bun run migrate*)`: `Bash(bun run migrate:*)` does not match `bun run migrate:up`, because the `:*` form is a prefix at a word boundary. This is Claude Code only; the `guard.writes.commands` patterns reach every agent that runs the guards ([Which agents run them](/guides/core-concepts/hooks-and-guards#which-agents-run-them)).

## What the answer is

The guard asks. It refuses only when the project sets `guard.asks: 'deny'`, or when the agent cannot ask ([First day: which agents are guarded](/guides/get-started/first-day#which-agents-are-guarded)).
