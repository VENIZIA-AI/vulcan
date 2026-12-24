---
title: vulcan package codemod
description: Rewrite @/ alias imports in one app or package to #src subpath imports without alias rewriting at build time.
---

# vulcan package codemod

Moves one app or package off the `@/` alias to Node `#src/*` subpath imports, which TypeScript, Bun, and Vite resolve natively (and the build writes into `dist/package.json`). Without `--write`, it previews changes and writes nothing.

```bash
bun node_modules/.bin/vulcan package codemod src-imports packages/api
bun node_modules/.bin/vulcan package codemod src-imports packages/api --write
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--write` | `false` | Write files instead of listing them. |
| `--list` | `false` | Print available codemods (`src-imports`). |

## What `src-imports` changes

| File | Change |
| --- | --- |
| `src/**/*.ts`, `src/**/*.tsx` | `@/common/x` becomes `#src/common/x`; folders get `/index` (`@/common` -> `#src/common/index`). Covers `from`, `import()`, `import '...'`, and `mock.module()`. |
| Same files | Relative imports gain their file extension (`./x` -> `./x.ts`, folder `./y` -> `./y/index.ts`). Extensions already present or missing targets stay untouched. |
| `package.json` | Adds `"imports": { "#src/*": "./src/*.js" }` after `type` unless `#src/*` already exists. |
| `tsconfig.json`, `.configs/**/tsconfig*.json` | Removes the `@/*` `paths` entry and enables `rewriteRelativeImportExtensions` if a relative import changed. |

- `@/` imports with no matching file under `src/`, and imports inside strings, comments, or templates, stay unchanged.
- Other `paths` entries are reported so you can move them to `imports` by hand.
- Running the codemod again is a no-op. Build the package once afterward so `dist/package.json` gets the emitted `imports` map.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success (previewed or written) |
| `1` | Unknown argument |
| `2` | Unknown codemod or missing folder |
