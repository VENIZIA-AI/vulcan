---
type: Convention
title: Coding style
description: How code is written in VULCAN - the base V-C rules as they show up in this repository.
tags: [conventions, style, code]
---

# Coding style

The rules are the `V-C-*` rules in `packages/cli/base/rules/`; this is how they look here.

- **Names.** VULCAN in prose, always caps. Files are kebab-case, named by role, never repeating the
  folder: `commands/sync.command.ts`, `sync/planner.ts`. Durable artifacts carry ISO
  dates (C-19).
  A class is named by what it is (`V-C01-001`, the `venizia` pack): `XxxHelper` has state; a static class is an access point named after its one thing (`AppEnv`), an `XxxUtility`, a role (`Reader`, `Store`) or a constants class (`HTTP`). Prefer the class of the concept a function works on, or a class named for what it handles (`Parser`, `HTTP`, `AbortSignals`); make a `*Utility` only when nothing else fits. That is guidance, not a ban; no lint or doctor check enforces it.
- **Options objects everywhere** (`V-C05-001`; the cost shows on an interface others implement: `IStorageHelper` carried three positional methods and its migration touched 72 call sites), with options that serve one concern grouped into a named sub-object, not prefixed siblings; verb-first arrow functions (`V-C08-002`); full-word names
  (`V-C08-001`); an instance is declared before it is awaited on (`await runner.run()`, never `await new X().run()`, `V-C05-002`).
- **Enumerable strings** are const classes, `extends ConstClass` (`values()`, `isValid`) (`V-C09-001`, the `venizia` pack) - see any
  `common/constants.ts`.
- **Scopes** are folders with `common/{constants,types,index}.ts` and an `index.ts` barrel (a few keep their
  constants in `constants.ts` at the scope root: `local`, `owner`, `visualize`, `wiki`);
  cross-scope imports go through the barrel. A folder next to a same-named file
  (`src/x/` and `src/x.ts`) is imported as `./x/index`, never `./x`.
- **No casts** (`V-C09-002`): narrow with a type predicate over an options holder
  (`isRecord({ value })`), annotate a callback's return type, use `satisfies`.
- **No silent catch** (`V-C03-001`): a caught error goes to stderr with the function name in brackets; in atlas a
  probe or fallback logs at debug (`StderrLogger.get('Class.method').debug(...)` of `@venizia/vulcan-okf`, silent by default). A catch that
  must stay silent (a hook protocol, a probe whose answer is the fallback) carries
  `// eslint-disable-next-line @venizia/no-silent-catch -- <reason>` (`bun lint` reads the `eslint-disable` and `oxlint-disable` comments).
- **Errors** are thrown with `throw VulcanError.of({ message, cause })` (`@venizia/no-new-error`), `cause` only when
  one is wrapped. `VulcanError` is the one error class of VULCAN, an `Error` in `packages/okf/src/common/error.ts`,
  imported from `@venizia/vulcan-okf` (by relative path inside okf). The one `new Error` with a lint disable is
  `ConstClass.values` in cli, because the blocking hooks load that file and must load no other package.
- **Wire names** in snake_case stay behind string-literal access at the boundary (`V-C08-003`).
- **Blank lines** between logical steps: after declarations and blocks, before `return` and control
  flow.
- **Plain output.** No emoji or decorative glyphs in anything printed or shipped; section banners in
  scripts are `# -----`.
- **Tests** name the module they cover (`sync/planner.test.ts`); helpers are `*.helper.ts`; every
  child process in a test is bounded (`Spawn.syncBounded`, or `timeout` plus `killSignal: 'SIGKILL'`).
- `make lint-all` is the shared style (`@venizia/dev-configs`, run by `bun lint` and `bun fmt`): each package's `.configs/linters/lint.toml` names the
  preset and holds the project's own rules, `no-console` off only for the files whose job is printing, any other note going through `StderrLogger.note`;
  `bun fmt` formats with the one `.configs/formatters/fmt.toml` at the root, passed with `--config` (make/lint-names.mk). It must be clean, warnings included.
