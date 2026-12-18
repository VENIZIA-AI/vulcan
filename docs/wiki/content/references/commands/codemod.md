---
title: vulcan package codemod
description: Move the imports of one app or package from the @/ alias to #src subpath imports, so the build needs no alias rewrite; it lists what it would write and writes only with --write.
---

# vulcan package codemod

This page helps you move an app or a package off the `@/` import alias. You need it when your code imports `@/common/x` and you want the build to rewrite no alias.

`#src/*` is a Node subpath import: the `imports` field of the package's `package.json` maps `#src/common/x` to `./src/common/x.js`, and TypeScript, Bun and Vite find the `.ts` or `.tsx` file behind it. The same field in the `package.json` that the build writes into `dist` maps it to the emitted files, so the emitted code resolves with no rewrite step.

Run the command from the root of the app or package, or name its folder:

```bash
bun node_modules/.bin/vulcan package codemod src-imports packages/api
bun node_modules/.bin/vulcan package codemod src-imports packages/api --write
```

Without `--write` it lists the files it would change and writes nothing.

## What it changes

| File | Change |
|---|---|
| `src/**/*.ts`, `src/**/*.tsx` | `@/common/x` becomes `#src/common/x`; a folder names its index, `@/common` becomes `#src/common/index`. This covers `from`, `import()`, `import '...'` and `mock.module()` |
| the same files | A relative import gets the extension of the file it names: `./x` becomes `./x.ts`, `./y` (a folder) becomes `./y/index.ts`. One that already has an extension, or names no file, stays |
| `package.json` | `"imports": { "#src/*": "./src/*.js" }` after `type`, unless `#src/*` is there already |
| `tsconfig.json`, `.configs/**/tsconfig*.json` | The `paths` entry of `@/*` is removed, and `rewriteRelativeImportExtensions` is turned on so `tsc` writes `.js` for the `.ts` imports |

An `@/` import that names no file under `src/` stays as it is, and so does an import written inside a string, a comment or a template. `rewriteRelativeImportExtensions` is turned on whenever a relative import was rewritten. When a tsconfig keeps other `paths` entries, the command names the file: move them to `imports` by hand. Running the command again changes nothing.

## Options

| Flag | Meaning |
|---|---|
| `--write` | Write the files; without it, list them |
| `--list` | Name the codemods (one today: `src-imports`) |

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done: the files it would write, or wrote |
| 1 | An argument it does not know |
| 2 | An unknown codemod, or a folder that does not exist |

After it runs, build the package once: the build writes the `package.json` of `dist` with the `imports` the emitted files need.
