---
title: Rule packs
description: What a rule pack is, how a project follows one, what the venizia pack adds besides rules, and its rules in one table.
---

# Rule packs

A rule pack is the set of rules for one stack: the rule files tagged with its name in `packs`, shipped in `@venizia/vulcan`. It is not part of the base rules every project gets. A project follows a pack by listing it in `agent.packs` in `.configs/vulcan.config.mts`:

```ts
import { defineConfig } from '@venizia/vulcan';

export default defineConfig({
  agent: {
    packs: ['venizia'],
  },
});
```

Then `vulcan project sync` names the pack's rules in the rules block of `AGENTS.md` and records their hashes in the manifest. `vulcan project doctor` accepts a citation of a pack rule only in a project that follows the pack, and says which pack holds it otherwise.

A pack also ships a config that is merged under the project's own. The `venizia` pack sets:

| Setting | Value |
|---|---|
| `agent.claude.settings.permissions.allow` | The gate commands `bun run typecheck`, `test` and `lint`, `bun test` and `bun check` |
| `project.presets` | The `ignis` backend and the `ardor` frontend presets |
| `knowledge.atlas.sources` | The `ignis`, `ardor` and `vulcan` repositories |
| `guard.outside` | `'deny'` |
| `check.commit.message.agent.signature` | `'deny'` |

A pack does not include another pack: list each one you follow. The project's own settings win over a pack's.

An identifier is never reused: a rule that moves to a pack keeps its ID, and the file stays in the folder of its group, tagged with the pack.

## The venizia pack

The pack holds the rules that bind the Venizia stack (Bun, `devz`, the vite builders, the house lint rules, IGNIS, ARDOR). The rule file holds the text: `bun node_modules/.bin/vulcan rules get <id>`.

| Rule | What it says | Enforced by |
|---|---|---|
| `V-B02-001` | One script set for every app | SOFT |
| `V-B02-002` | Agent scripting uses bun | SOFT |
| `V-B03-004` | A downstream suite tests the built output, not the source | SOFT |
| `V-C00-001` | Use async and await; run independent work together | LINT, SOFT |
| `V-C00-002` | A React hook callback has no async and no await | LINT |
| `V-C00-003` | Waiting, time limits, concurrency caps and background work use Execution | LINT, SOFT |
| `V-C00-004` | Work that leaves the request carries its user and tenant as values | SOFT |
| `V-C01-001` | A class is named by what it is | SOFT |
| `V-C01-002` | A public interface goes through an abstract class | SOFT |
| `V-C02-003` | An export a package publishes carries TSDoc | SOFT |
| `V-C03-002` | Build errors with getError, never new Error or new ApplicationError | SOFT |
| `V-C04-001` | A new artifact type uses ArtifactTypes.define | SOFT |
| `V-C04-002` | A model is a table const, enrichers and defineEntity | SOFT |
| `V-C04-003` | A repository is the only door to its datasource | SOFT |
| `V-C04-004` | Routes are declared in one typed RouteConfigs const | SOFT |
| `V-C04-005` | Every constructor parameter of an injected class carries @inject | SOFT |
| `V-C04-006` | Export only what a user writes | SOFT |
| `V-C04-007` | A migration is safe for existing data and for the version still running | SOFT |
| `V-C04-008` | An index, a check, a constraint and a column are declared in the model schema | SOFT |
| `V-C05-002` | Declare the instance, then await on its own line | LINT |
| `V-C05-003` | Every public method takes one options object | SOFT |
| `V-C07-001` | One role per file, one barrel per folder | SOFT |
| `V-C07-002` | A file is named one of two ways | SOFT |
| `V-C08-002` | A function name opens with its verb | LINT, SOFT |
| `V-C09-001` | Enumerable strings are a const class plus TConstValue | SOFT |
| `V-C09-004` | Type against the interface, never the concrete class | SOFT |
| `V-C09-005` | A measured quantity is { value, unit } | LINT, SOFT |
| `V-C09-006` | Use the shared type shapes | LINT, SOFT |
| `V-P00-004` | Use the Venizia frameworks fully | SOFT |
| `V-P00-005` | Read the reuse index before you write a helper | SOFT |
| `V-P03-001` | Finish a framework change up the fixed done ladder, in order | SOFT |
| `V-P03-002` | Treat every shipped export as having consumers you cannot see | SOFT |
