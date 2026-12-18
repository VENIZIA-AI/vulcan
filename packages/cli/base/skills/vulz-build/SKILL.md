---
name: vulz-build
description: Builds a feature or a change to existing code - an endpoint, a service, a page, a new app or package - from the approved goal to a reviewed, tested change, with every convention and API looked up in atlas. Use when asked to build, add, change, refactor or remove code, or how a feature would be built here. Load it before you answer, a question about the workflow included, because its first step is a lookup in atlas.
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash, Agent
---

# Build a feature

The project's framework, its conventions and its APIs live in atlas. Every fact you state about how
things are done here is **grounded**: it comes from an atlas call made in this session, quoted with
its source. A plan step that depends on a lookup is written after the lookup ran. The user decides
when to commit.

The request names the feature. With none, ask what to build.

**Ground first, every time** - for a named feature and for a question about this workflow alike.
Before your first answer, call `search` for how a feature is built in this project and `presets`.
Open the answer with one quoted hit and the preset list (each preset with the apps and libraries
it creates), then describe the steps below.

**Contents**: [Checklist](#checklist) · [1. Settle the goal](#1-settle-the-goal) · [2. Ground the conventions](#2-ground-the-conventions) · [3. Design the interface](#3-design-the-interface) · [4. Build slice by slice](#4-build-slice-by-slice) · [5. Check](#5-check) · [6. Update docs and knowledge](#6-update-docs-and-knowledge) · [7. Review and hand over](#7-review-and-hand-over)

## Checklist

Simple first (V-C06-002): reuse before you write, write the least code, and measure a performance claim.

Copy it into your reply and tick each box when its criterion holds:

```
- [ ] 1. Goal settled        - an approved card from vulz-plan, with its slices and Docs impact
- [ ] 2. Conventions grounded - each layer the feature touches has an atlas hit you quote, and what already exists is listed
- [ ] 3. Interface approved   - the user said yes to the interface and the seams to test
- [ ] 4. Slices built         - every slice went red, then green; every import came from `symbol`
- [ ] 5. Checks green         - typecheck, lint, test, vulcan project doctor passed; the real behaviour shown
- [ ] 6. Docs and knowledge current - Docs impact delivered, the docs gates green, each changed fact in the bundle
- [ ] 7. Diff reviewed        - reviewed as vulz-review says, findings dispositioned, summary given with what was skipped
```

## 1. Settle the goal

No approved card: load the `vulz-plan` skill and stop there. It chooses the lane, asks the open decisions
once, writes the card with its claims, its **Docs impact** and its slices, and waits for approval. A
question about how the project or its framework works is a fact: look it up in atlas (step 2), never ask
it.

Done when the card is approved.

## 2. Ground the conventions

For each layer the feature touches, find how this project already does it:

| You need | Call |
|---|---|
| How a feature of this kind is organised (routes, controllers, services, repositories, datasources, pages) | `search` with the kind and the layer, then `get` on the best hits |
| The project's own concepts and decisions | `search` with `corpus: "knowledge"` |
| A new app or a shared package | `presets`, then the exact `vulcan package add` command it returns |
| What changed in a release you depend on | `changes`, `version` |

A knowledge page under `.agents/knowledge/packages/` is a summary of what a package is; the way
code is written comes from atlas. When atlas has nothing on a point, tell the user and mark the
point **unverified**.

Then list what already exists for the feature before you design anything: the code and precedent in
this repository, what the framework provides (its `symbol` and `search` hits), what the runtime and
the installed libraries already do. Say, per piece of the feature, "reused: X" or "new: why nothing
above covers it" (V-P00-003).

Done when each layer has a quoted atlas hit, or is marked unverified, and each piece is marked reused or new.

## 3. Design the interface

Propose what callers see, before any code: routes with their request and response schemas, class
and method names, options, configuration and environment keys, files to add. Aim for a **deep**
interface: the fewest methods and parameters that cover the behaviour, with the complexity behind
them. Name the convention behind each choice and the atlas hit it came from.

Then name the **seams** to test (where a test lives: `node_modules/@venizia/vulcan/base/references/testing.md`): the public interfaces where a test observes the behaviour (an
HTTP route, a service method, a page's rendered output). Tests live at these seams only.

When the card calls for the design pass (`node_modules/@venizia/vulcan/base/references/design-pass.md`), its decisions come first.

Lane S (see `vulz-plan`): the interface and the seams are one line of the card, with no separate approval.

Done when the user approves the interface and the seams, or the lane S card holds them.

## 4. Build slice by slice

For each slice of the card, in order (the first is the simplest path end to end):

1. Write one test at the slice's seam. Its expected values come from the spec or a worked example,
   computed independently of the code under test. Run it: it goes **red**, for the reason you expect.
2. Call `symbol` for each export of the framework or of a workspace package you are about to
   import or call, and use the signature and import path it returns.
3. Write the smallest code that turns the test **green**: only what the slice needs, nothing for a
   later need. Keep its validation, error handling, security and data safety (V-C06-002). Mark a
   deliberate shortcut in the code with `// SHORTCUT: <what>, <why>, <revisit when>` (V-B00-002). Run it.

A database change is a migration file you write and hand to the user to apply.

How to test, what a test must not do, and when to mock: `node_modules/@venizia/vulcan/base/references/testing.md`. A slice that
changes user-visible behaviour, a public API, a convention or a knowledge fact is not complete until its
docs slice is delivered in step 6. Work you hand to a subagent follows `node_modules/@venizia/vulcan/base/references/delegation-brief.md`.

Done when every slice went red, then green.

## 5. Check

Run the app's `typecheck`, `lint` and `test`, then `bun node_modules/.bin/vulcan project doctor` from the project root, and read each
output. Then show the real behaviour: start the app and call the endpoint, or open the page, and
paste what came back.

Done when every check passed in this session and the behaviour is shown.

## 6. Update docs and knowledge

When **Docs impact** is not `none`, run the `vulz-docs` skill now, after the checks of step 5 and before
review: the page, the changelog item and the docs gates are its job. Each fact about the project that
changed - a new concept, a decision, a gotcha - goes into the knowledge bundle in the same change.

Done when the docs gates are green and the bundle matches the change.

## 7. Review and hand over

Review with the `vulz-review` skill, as the lane asks. Its Standards pass writes the rules checked, the
list the pull request carries. Refactor here, with the tests green. Fix what the findings adopt, then report
with the `vulz-report` skill: the checks you ran and their results, and an end line "Skipped / not checked /
shortcuts": what you did not run, what you did not verify, and every `SHORTCUT:` you added - or "none"
(V-B00-002). The user decides when to commit.

Done when the diff is clean, the rules checked are written, the summary names every check and its result,
and the skipped line is there.
