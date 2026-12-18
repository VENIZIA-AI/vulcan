---
name: vulz-visualize
description: 'Makes one static HTML page from a JSON spec, with a slide mode for presenting: a flow, a status, options compared, a timeline, findings with charts, a before and after. Use when asked to draw how something works, or for a page, diagram, chart or slides to present something visually. Skip for a plain written answer, long documents (vulz-docs) and UI mockups of a product.'
user-invocable: true
allowed-tools: Read, Write, Edit, Grep, Glob, Bash
---

# Visualize work

A page is for a reader who should understand in one look: a status, a handoff, how something works, options
compared, a brainstorm, a plan, findings, a decision. You write a small JSON spec; `vulcan page new` turns it
into one self-contained HTML file in `.agents/local/prototypes/` (gitignored), with a slide mode for walking someone
through it. The page loads nothing from the network, and nothing is published anywhere: the reader opens the file.

**Contents**: [Checklist](#checklist) · [1. Decide the page](#1-decide-the-page) · [2. Write the spec](#2-write-the-spec) · [3. Render](#3-render) · [4. Look at it](#4-look-at-it) · [5. Hand it over](#5-hand-it-over)

## Checklist

```
- [ ] 1. Page decided     - one question it answers, the kind that fits it, small enough for one page
- [ ] 2. Spec written     - the takeaway as the title, a verdict, every arrow a verb, evidence labelled honestly
- [ ] 3. Rendered         - `vulcan page new` accepted the spec and said which checks ran
- [ ] 4. Looked at        - in a browser at 390 and 1280 px, or reported as not browser-checked
- [ ] 5. Handed over      - the full path and one line on what the page shows
```

## 1. Decide the page

One page answers one question, and the question picks the kind: a status or handoff, a flow, a
comparison, an idea map, a timeline, findings, a decision record, a before and after. The table of kinds
is in [references/spec.md](references/spec.md).

A page holds at most 25 boxes and 40 arrows, and stays under 80 KB; what does not fit is two pages, not one
dense page. A long explanation is a document (see `vulz-docs`), not a page.

Done when you can say the question in one sentence and name the kind.

## 2. Write the spec

Put it in `.agents/tmp/<name>.json`. The fields, their limits and two worked specs are in
[references/spec.md](references/spec.md); `bun node_modules/.bin/vulcan page schema` (from the project root)
prints the schema. The command checks every limit and refuses what breaks one. What it cannot judge is yours:

- **The title states the takeaway**, not the topic: "The form saves only inside the project", not "Profile
  form". The **verdict** is one sentence the reader can stop at.
- **Every arrow carries a verb** (`asks`, `saves`, `feeds`). Place boxes by how they connect: the main path
  left to right, branches on the next row.
- **Label evidence honestly**: `verified` only for a probe you ran in this session, `inferred` for a
  conclusion you drew, `guess` for the rest. A claim that something is published or live needs its
  public-state probe (`node_modules/@venizia/vulcan/base/references/evidence.md`).
- **A comparison names its scores for what they are**: a 1 to 5 judgement, not a measurement. Mark one option
  `recommended` only when you recommend it, with the reason in the verdict.
- **Findings are numbers you measured**, each chart with a unit and a title that says what it shows. Give the
  data and the question; the page picks the form:

  | The reader's question | Give the spec |
  |---|---|
  | How many, how much: one to three figures | `findings.numbers` |
  | Where is it heading | `findings.numbers` with `trend`, or a `line` |
  | Which is biggest, how do names rank | `bar` |
  | How is one whole split | `donut` |
  | How do groups compare, each split in parts | `stack` |
  | How far along is each thing against its limit | `meter` |
  | What are the exact values | `table` |
  | One series is the point among several | `line` with `emphasis` |

- **The owner's map**: a `minimap` row for each step, what the owner has to do in `actions`, then the
  decisions. Say each fact once. A decision is a question, two or three options and a reason; code, names and
  commands go in its `detail`.
- **Say where a claim comes from**: a box that states how the code works carries a `source` you read in this
  session. Explain the words the reader may not know in `terms`.
- **No secrets, no private data** in any field: the page is a file others may open.
- **Language and colour are the project's**: the page takes the owner's language from the profile and the
  project's `theme`. Leave `accent` out, unless you draw a page about another project.

Write plainly: one idea per sentence, about 20 words or fewer (the render warns over 30); the words the owner
uses; no code, flags or paths in prose; a number with its unit and what it counts.

Done when each arrow has a verb and each evidence row has a label you can defend.

## 3. Render

```
bun node_modules/.bin/vulcan page new .agents/tmp/<name>.json --out <name>
```

It validates the spec (shape, limits, unique ids, every arrow and step pointing at a box, one box per cell),
escapes all text, applies a policy that allows only the page's own style and script, refuses a page over
150 KB (it warns over 80 KB), and writes `.agents/local/prototypes/<name>.html` whole - a failed spec never replaces the last good
page. It prints the path and the checks that ran. Fix every problem it lists and run it again.

Done when it prints the path.

## 4. Look at it

The command cannot see the page. Open it in a browser at 390 px and at 1280 px (a browser tool, or ask the
owner to open it) and check: the page does not scroll sideways (at 390 px a figure gives way to a list),
no text is smaller than 12 px, nothing overlaps (arrow labels against boxes), both themes are readable (the
sun and moon switch at the top flips them), the page is complete with the script off,
hover or focus on a box shows its detail, Next steps through the lit boxes, on a page that is not for the owner (no steps, actions or decisions) the **Present** button (or `?present=1`) walks the sections as slides with the arrow keys and Escape leaves, and the console is clean.

Cards side by side line up: the same part of every card sits at the same height. A page that misaligns
is a defect of the generator: say so, do not pad the text.

If you could not open it, say "not browser-checked". Never describe a page as checked when only the
command ran.

Done when you report which checks ran and which did not.

## 5. Hand it over

Give the full path of the page and one line on what it shows, with the `vulz-report` skill. Do not publish
it, upload it or serve it beyond a local check. Pages stay in `.agents/local/prototypes/` until the owner
deletes them; remove your spec from `.agents/tmp/` when you are done (V-B01-001).
