---
title: Rule packs
description: What a rule pack is, how a project follows one, and which identifiers a pack keeps.
---

# Rule packs

A rule pack is the set of rules for one stack.

A rule pack is the set of rules for one stack: the rule files tagged with its name in `packs`, shipped in `@venizia/vulcan` under `base/rules/`. It is not part of the base rules every project gets: a project follows it by listing it in `.configs/vulcan.config.*`, and `vulcan project sync` then names it in the rules block of `AGENTS.md` and records its rule hashes in the manifest.

```ts
export default {
  agent: {
    packs: ['venizia'],
  },
} satisfies VulcanConfigType;
```

The `venizia` pack holds the rules that bind the Venizia stack (Bun, `devz`, the vite builders, the house lint rules, IGNIS, ARDOR). Five of them were base rules and keep the IDs they had there; the others were never base rules. `vulcan project doctor` accepts a citation of one only in a project that follows the pack, and says which pack holds it otherwise.

- `V-B02-001` - One script set for every app, backend and frontend.
  - Enforced by: SOFT
  - `server:dev` (`NODE_ENV=development bun run src/index.ts` for a backend, `vite --config .configs/builders/vite.config.mts` for a frontend)
  - `compile` (`bun .configs/builders/compile.ts` for a backend, `vite build --config .configs/builders/vite.config.mts` for a frontend)
  - `typecheck` (`bun check`)
  - `lint` (`bun --config=.configs/linters/lint.toml lint --no-script --max-warnings=0`)
  - `lint:fix` (`bun --config=.configs/linters/lint.toml lint --no-script --fix`)
  - `test` (`bun test`)
  - `clean` (`devz clean`)
  - The logic lives in `.configs/builders/` or in `devz`, never in the `package.json` string.
  - No `dev`, `start`, `build`, `rebuild`, `preview` or `server:prod`.
  - A domain extra such as `migrate:dev` is fine.
  - An app root holds only `.configs/`, `src/`, `package.json`, `tsconfig.json` and `.env.example`.
  - Every other config lives in `.configs/{builders,linters,formatters}/`.
  - A library package keeps Makefile targets: `build`, `typecheck`, `lint`, `lint-fix`, `test`, `clean`.
- `V-B02-002` - Agent scripting uses bun by default: a script you write to do a task is `bun -e '…'` or `bun file.ts`, with `Bun.file()` for files.
  - Enforced by: SOFT
  - Python or another language is allowed when the task needs it, such as an existing project script or a tool only that language has.
  - You say so in one line.
- `V-B03-004` - A downstream package's test suite loads the built output of the packages it imports, not their source. A source change in one package is invisible to another package's tests until the changed package is rebuilt.
  - Enforced by: SOFT
- `V-C08-002` - A function name opens with its verb: `generate` `build` `to` `is` `has` `assert` `extract` `enrich` `get` `resolve`.
  - Enforced by: LINT (arrow functions, not `function` declarations: `func-style` of the `bun lint` preset of `@venizia/dev-configs`, tests exempt, after dev-configs 0.5.0-8; do not churn existing ones) + SOFT
  - `is*` returns a boolean and leaves the branch to the caller.
  - `assert*` throws and returns `void`.
  - `has*` is the ownership question (`hasBucket`, never `isBucketExists`).
  - That list is for UTILITY functions; service methods lean on a wider set.
  - An exported function is a static member of a class named by `V-C01-001`: `ForeignApplicationTypes.isValid(value)`, not `isForeignType(value)`.
  - State plus the operations on it live in the same kind of class, the `LoggerFactory` shape, never module-level `let` plus exported arrows.
  - The one exception is a function a framework already exports (IGNIS `getError`): use it, never write another.
  - A function that is not exported is an arrow: `func-style` refuses a `function` declaration, not `const f = function () {}`.
- `V-C09-001` - Enumerable strings are a const class plus `TConstValue`, never a raw string-literal union.
  - Enforced by: SOFT - lint (`@venizia/const-class-values`, warn; shortened once it is an error) in a project that uses the `bun lint` preset of `@venizia/dev-configs`
  - Such a class `extends ConstClass`, the base that gives `values()` and `isValid(value)` (a type guard), so a runtime check exists wherever a value crosses a boundary.
    - `values()` returns the string statics, once each, as a non-empty tuple that throws when empty.
  - It declares no set and no `isValid` of its own.
  - A project whose framework ships `ConstClass` imports it from the framework's `common` helpers entry, which is browser-safe, and never writes a copy.
  - A class whose values are numbers does not extend it.
  - The values of a new class are UPPER_CASE like their keys (`static readonly ROLLED_BACK = 'ROLLED_BACK'`, IGNIS `TransactionStates`); a class that exists keeps its stored values.
  - The `T`/`I` prefix follows the declaration keyword: `type` gets `T`, `interface` gets `I`.
  - An interface turned into a type alias is renamed.
- `V-C05-002` - Declare the instance, then await on its own line (never `await new X().method()`).
  - Enforced by: LINT (`@venizia/no-await-new-chain`, `venizia/…` up to dev-configs 0.5.0-8) in a project that uses the `bun lint` preset of `@venizia/dev-configs`
- `V-C01-001` - A class is named by what it is.
  - Enforced by: SOFT
  - A Helper is an object you `new` or bind in the container, with state (config, connection, logger, lifecycle).
    - `XxxHelper`, extending `BaseHelper`, in `helpers/`.
  - Anything else is a static class, one of the next four, and it extends nothing: `BaseHelper` is for a Helper only.
  - An access point to one thing (a config source, the clipboard, browser storage, the env) is named after that thing with no suffix, such as `RuntimeConfig`, `BrowserClipboard`, `BrowserStorage`, `AppEnv`, and the call reads naturally: `RuntimeConfig.get(...)`.
  - A Utility is a bag of static pure functions about one data type or topic: `XxxUtility`, in `utilities/`, such as `RecordUtility`, `ParseUtility`.
  - A role class is named by its role: `Reader`, `Builder`, `Encoder`, `Factory` (the shape `V-C08-002` describes), `Registry`, `Store`, `Guard`.
    - A factory that makes one type is `XFactory.build()`.
    - One that makes several types has ONE general entry that takes a discriminated `type`: `ForeignApplications.from({ type: ForeignApplicationTypes.ARDOR, options })`.
    - Next to it, one named shorthand per type that only calls it and holds no logic: `fromArdor({ application })`, `fromBridge({ provider })`.
    - The `type` values are a const class (`V-C09-001`).
    - Each type has its own named options interface, mapped in one `I<Name>OptionsMap` (type to options) that the union is derived from; a shorthand takes that options interface directly.
  - A constants class holds `static readonly` values only and is named for the group: `HTTP`, `RequestTypes`, `CoreBindings`.
    - The constants of one protocol live in one namespace (`HTTP.*`), and the classes that work with it share one prefix (`Http*`).
- `V-C01-002` - A public interface is implemented through an abstract class, never directly.
  - Enforced by: SOFT
  - It applies when the interface has two or more implementations or is an extension point for others.
  - `IController` <- `AbstractRestController` (the shared invariants and the public methods) <- `BaseRestController`, the same shape as `AbstractArdorApplication` <- `BaseArdorApplication`.
  - One internal implementation needs no abstract layer.
- `V-C03-002` - Build an error with `getError({ ... })` or `ApplicationError.getError({ ... })`, and throw it with `throw getError(...)` or `ApplicationError.throw({ ... })`.
  - Enforced by: SOFT
  - Never `new ApplicationError(...)`.
  - The message is `[scope] what happened | what to do`.
- `V-C05-003` - Every public method takes one options object (`V-C05-001`), dispatch-style calls too.
  - Enforced by: SOFT
  - `invoke({ command, args })` and `listen({ event, listener })`, never `invoke('cmd', args)`.
  - Type the commands and events in a map, so a wrong name or wrong arguments is a compile error and not a cast.
- `V-C09-004` - Type against the interface, never the concrete class.
  - Enforced by: SOFT
  - A field, a map, a parameter and a return type say `IIPCChannel`, not `IPCChannel`.
  - The class name appears only at `new` and `extends`.
- `V-C04-001` - A new artifact type (a stereotype decorator) is made only with IGNIS `ArtifactTypes.define({ type, namespace, scope })`, never hand-rolled on `injectable`.
  - Enforced by: SOFT
  - Reuse an existing stereotype first: `@controller` with a transport covers most new surfaces.
- `V-C09-005` - A quantity with a unit, in an option or a public API, is an object `{ value, unit }` with the unit from a `ConstClass` of units, never a bare number with the unit in its name (`timeoutMs`, `maxBytes`, `rateKbps`) or computed inline. Shipped: `IDuration` with `DurationUnits`, `ISize` with `SizeUnits`; a missing kind is defined once in the same shape.
  - Enforced by: LINT (`@venizia/no-unit-suffixed-quantity`) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1-4, + SOFT - review; grep for unit suffixes (`Ms`, `Bytes`, `Px`) and `* 1024` in config
- `V-C09-006` - A type that is a value or a promise, a value or a resolver, nullable or a class uses `TValueOrPromise`, `TValueOrResolver`, `TNullable` or `TClass` of IGNIS, never the union written by hand.
  - Enforced by: LINT (`@venizia/prefer-shared-value-types`, `@venizia/prefer-tnullable`) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1-4, + SOFT
- `V-C04-002` - A model file `<entity>.model.ts` holds the table const `<entity>Table`, the `@model()` class that extends `ModelFactory.defineEntity({ table, relations })`, and `export type T<Entity>`, in that order.
  - Enforced by: SOFT - review; grep `static override schema = pgTable` finds the old form
- `V-C04-003` - A repository is `@repository({ model, dataSource }) class <Entity>Repository extends <framework base><typeof <entity>Table>` with no constructor, and only models, datasources and repositories import the ORM.
  - Enforced by: SOFT - review; grep `from 'drizzle-orm` outside models and datasources
- `V-C04-004` - Plain CRUD is `CrudControllerFactory.build({ repository, routes })`; any other route is declared in one `RouteConfigs` const that `satisfies Record<string, IAuthRouteConfig>`, keyed by an UPPER_CASE name.
  - Enforced by: SOFT - lint (`@venizia/typed-route-context`, `@venizia/prefer-http-method`) for part of it; review for the rest
- `V-C07-001` - A file holds one exported class and is named for it with its role as a singular suffix (`product.repository.ts`), and every folder has an `index.ts` that only re-exports.
  - Enforced by: SOFT - `vulcan check layout` (plural suffix, mixed folder, long file over 600 lines); review for the rest
- `V-C07-002` - A file is named `<name>.<role>.ts` with a singular role, or, in a folder named after its entity, by the bare role (`category/schema.ts`); one entity uses one way.
  - Enforced by: SOFT - `vulcan check layout` (plural suffix); review for the rest
- `V-C04-005` - Every constructor parameter of a container-instantiated class carries `@inject`. Options the class needs go in the options object passed to its base class, not in an undecorated parameter.
  - Enforced by: SOFT
- `V-C04-006` - A package's public surface is what an app author writes in the docs and examples; an export, option or constant with no use outside its own file and its tests is deleted; nothing ships for a feature that is not built; one namespace per side or role.
  - Enforced by: SOFT - review; the public-surface check of a repo that has one
- `V-C02-003` - Every export reachable from a published package's `exports` entry, except one marked `@internal`, carries TSDoc in the format of `V-C02-001`.
  - Enforced by: SOFT - a project's own API gate may list public exports with no TSDoc; review for the rest
- `V-C00-001` - Write async code with `async` and `await`. Calls that do not depend on each other run together with `Promise.all`. An `await` in a loop is for steps whose order matters; a loop of independent calls uses `Promise.all`, or `Execution.withLimit` when it needs a cap (V-C00-003).
  - Enforced by: LINT (`@venizia/prefer-promise-all`) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1-1, + SOFT
- `V-C00-002` - Nothing inside a hook callback is `async` or uses `await`: not the callback, not a function declared in it. Start the call, chain `.then` and `.catch`, and return a cleanup that aborts it. Two or more dependent steps, or a `try`/`finally`, go in a plain `async` function declared outside the hook (V-C00-001); the hook calls it with `.then` and `.catch` and passes the signal.
  - Enforced by: LINT (`@venizia/no-async-hook-callback`) in a project that uses the React preset of `bun lint` from `@venizia/dev-configs` 0.5.1-1
- `V-C00-003` - Use the `Execution` helpers of `@venizia/ignis-helpers/core`, never a hand-rolled one.
  - Enforced by: LINT (`@venizia/prefer-execution-sleep`; `@venizia/prefer-framework-api` row `promise-race-timeout`, only in a package that depends on `@venizia/ignis`) in a project that uses the `bun lint` preset of `@venizia/dev-configs` 0.5.1-1, + SOFT
- `V-P00-004` - Use the Venizia frameworks fully (extends `V-P00-003`).
  - Enforced by: SOFT - the rules block of AGENTS.md
  - A Venizia project uses IGNIS (server), ARDOR (UI) and VULCAN (tools) fully.
  - Before you write a new helper, hook, class or constant, look it up with atlas (`symbol`, `search`) in ignis, ardor and vulcan.
  - The pull request names what it reused.
- `V-P00-005` - Before you write a helper, a type alias or a raw platform call, look the need up in the reuse index and use what it names (extends `V-P00-004`).
  - Enforced by: SOFT - lint (`@venizia/prefer-framework-api`, `@venizia/prefer-execution-sleep`, `@venizia/prefer-tnullable`, `@venizia/prefer-http-method`) for the rows it knows; review for the rest
- `V-P03-001` - Done climbs a fixed ladder, in order: tests written and green, then build green and lint at zero, then downstream usage crosschecked, then `docs/wiki` updated, then the knowledge bundle updated.
  - Enforced by: SOFT
- `V-P03-002` - "No usage in this repo" never justifies deleting or reshaping a public export on its own. Park the change or ask the owner. Whether a change breaks users is decided by the tagged release, not by the working tree.
  - Enforced by: SOFT

## Identifiers are never reused

An identifier the base drops is never given to another rule. The five rules that moved to the `venizia` pack keep theirs; each is a file in the folder of its group, tagged with the pack.

## Identifiers and aliases

A base ID is `V-<group><2-digit topic>-<3-digit order>`, for example `V-W01-001`; the group letter and the topic number say where the rule sits in the tables of this page. The IDs the rules had before 0.5.1 (`V-W-02`) are listed in each rule file as `aliases: [V-W-02]` in its frontmatter. The lookup keeps them for good: `vulcan rules get V-W-02`, `vulcan rules search` when the whole query is the alias (a query with more words finds a rule by its text, not by its aliases) and the citation check of `vulcan project doctor` read an alias as the rule it names. The config reads them until 0.6.0: the keys `rules` and `agent.digest.oftenDropped`, and `guard.writes.commands[].rule`. `vulcan project doctor` warns with the ID to write for each alias in the config, and `vulcan config codemod rule-ids --write` rewrites the aliases in `.configs/` and in the project's own rules. Until 0.6.0 the manifest `vulcan project sync` writes names the two write rules by their earlier IDs, so hooks pinned to an earlier release keep checking.
