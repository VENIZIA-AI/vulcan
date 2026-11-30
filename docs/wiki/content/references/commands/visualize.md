---
title: vulcan page new
description: Make one small static HTML page - a status, a flow, a comparison, an explainer, findings with charts - from a JSON spec, in a gitignored folder inside the project, with a slide mode. Nothing is published.
---

# vulcan page new

`vulcan page new <spec.json>` turns a JSON file, called a spec, into one self-contained HTML page. It writes the page to `.agents/local/prototypes/<name>.html`, a gitignored folder inside the project. Use it when a reader should understand in one look: a status or a handoff, how something flows or is built, options compared with a pick, a brainstorm, an explanation, a timeline, findings with charts, or a decision record. The page loads nothing from the network, uses no font file, icon font or image, and is never published; you open the file.

The page's name comes from the spec's file name, or from `--out`. Either way the name is cleaned the same way: the extension is dropped, letters become lowercase, other characters become dashes, the name is cut to 64 characters, and leading and trailing dashes are removed. When nothing is left after that, the command exits with 1.

| Command | What it does |
|---|---|
| `vulcan page new <spec.json>` | Renders the page; the name is the spec's file name, cleaned as above |
| `vulcan page new <spec.json> --out <name>` | Names the page yourself; the name is cleaned the same way (lowercase letters, digits, dashes) |
| `vulcan page schema` | Prints the spec's JSON Schema; no project is needed |

## What it checks

The command validates the spec before it writes anything. It checks the shape, the limits, that ids are unique, that every arrow, step and link points at a box, that there is one box per cell, that scores match their criteria, and that chart values match their labels. It escapes every text. It also adds a policy that allows only the page's own style and script.

Size is checked too. A page over 80 KB gets a warning. A page over 150 KB is refused. A typical page is 30 to 60 KB, most of it the page's own style.

A last check reads the written markup itself. It refuses a page that has a tag or an attribute that loads something, an inline style or handler, a link that is not an https link and not a link to a place on the same page, or more than the one style and two scripts its policy names.

The command also checks the project colour. Every text, mark and fill pair has to pass its contrast ratio in both themes. A colour that fails is refused, and the message shows the ratio it reached.

A sentence of more than 30 words in the spec's prose gets a warning.

The page is written whole: a failed render never replaces the last good page.

Where the output goes: the page's path is printed on stdout. Warnings, the size of the page, the checks that ran, and the browser note go to stderr. The browser note says that **a browser check was not run here**. Looking at the page at 390 and 1280 px is the caller's job, and it is reported as done or not done.

## The kinds

A page is one light column about 960 px wide. A part with a figure can be up to 1120 px wide. The parts come in a fixed order: the head, a contents line, what you need to do, the decisions, the steps, then a flow, the written sections, an architecture, a compare view, a sequence, a lifecycle, a tree, a comparison, an idea map, an explainer, a timeline, findings, grades, metrics, a before and after, a decision record, the evidence, the risks, the log, the terms, the sources and the links. The fields of each kind are in the [spec reference](/references/skills) of the `visualize-work` skill.

- **Status and handoff**: a head with the state as an icon and a word, the title, one sentence, the date and the scope. Your actions are a numbered list with no heading of their own. Each decision is a numbered card with a question, two or three options, the reason and, last, a detail in small monospace; the recommended option is tagged, and every decision needs exactly one recommended option. The steps are one list of rows with a name, a note and an icon; a step that is not started shows its number. Done rows are muted and the next one is tinted. Background goes in `sections`: paragraphs, code, quotes and lists.
- **Flow and architecture**: boxes and labelled arrows on a grid, or layers with links between boxes. A box can carry a state: a colour, an icon and a word. In a flow, Play starts and pauses the arrow animation. Each step is a button that lights its boxes and arrows; pressing it again clears them, and `All steps` clears them too. There is no `Next` button for steps. Play shows only when the flow has arrows and more than one step. The architecture figure has no Play button.
- **Compare**: two ways of doing the same thing drawn as one figure. An edge only in the second way is heavy and solid with a `+`. An edge only in the first is dotted with a `-`. The legend and the phone list say the words, so colour is never the only difference. A compare with no edge that differs is refused.
- **Sources and terms**: a flow box, a flow step or a compare box can carry a `source`: `repo`, a 40-character `commit`, `path` and `lines`. It is shown as `repo@commit:path:lines` and listed once in a Sources part. A short commit, an absolute path, a `..` in the path, or a path with `~`, `://` or `%` is refused. A `terms` list explains words the reader may not know. A term that never appears in the page is a warning; a term listed twice is refused.
- **Sequence, lifecycle and tree**: lanes for the participants with one arrow per message (a call, a reply, or a call that does not wait); states with a start, ends and the trigger on each move; a root with children nested up to four levels. Each is drawn as a figure on a wide screen and is a list on a phone.
- **Comparison**: scores of 1 to 5 per criterion, totalled and drawn as bars, an option card each with pros and cons. The recommended option is tagged, and a comparison allows only one recommended option.
- **Idea map, explainer, timeline, decision record**: a centre with clusters of ideas; numbered steps on a rail with a small diagram for each; dated items on a vertical rail; the context, the options, the decision as a pull-quote and the consequences.
- **Findings**: key numbers with an optional trend line, and bar, line, donut, stack, meter and table charts drawn from the data as inline SVG in a fixed colour order. The page picks the form from the data. For a bar chart, three or more labels that are all dates or times make a line. Otherwise three values or fewer make a stat line. Other data makes bars, largest first. When every label starts with a number (or a bound such as `<10`), they keep their order. Past 8 bars, and past 5 series of a stacked bar, the rest is added into `Other`. The parts of a whole are one segmented bar (ranked bars past five), and a list of more than eight short items takes two columns. Each chart has its numbers as a table view.
- **Before and after**: two columns, the lines that changed highlighted and marked `+` or `-`.

## The page

Every state has an icon and a word, never colour alone. This covers the status, each step row and each evidence tag.

On a step row you see the icon. The word is read by screen readers and is shown in a key under the list, for done, in progress, waiting, blocked and dropped. A step that is not started shows its number.

The evidence tags are verified, inferred and guess.

Light and dark follow the system, with a sun and moon switch at the right of the head. The choice is remembered in the browser of the reader.

The contents line lists the parts of the page. It shows a count only for decisions, steps (done out of all), evidence and risks.

Cards in a row share their rows: the score, the title, each criterion and each pro of one comparison card, the finding tiles, the flow steps, the idea-map branches, the charts and the terms sit at the same height in every card of a row, whatever wraps or is missing. This is CSS grid with `subgrid`, and it falls back to one column on a phone. A test measures the offsets in headless Chrome.

The page fits a phone without sideways scrolling. A figure is drawn whole while its text stays at 12 px or more. On a narrower screen the figure gives way to a list, and tables become one block per row with the column names beside the values.

A page for the owner (steps, actions or decisions) is read, not presented. On any other page, **Present** (or `?present=1` on the address) turns the sections into slides: the arrow keys, Space, Page Up and Page Down step, Home and End jump, Escape leaves, and the buttons at the foot do the same on a phone. Print gives every section one after another, with the figure and without the phone list. With no script, in print, or with reduced motion, the final state shows.

The look is the one of this wiki: the page uses Inter when it is installed, and system fonts when it is not, plus a monospace stack. Text sizes are mainly 28, 20, 16 and 13 px, with some 14 and 18 px. Corners are 4 px, and there is one accent colour for what needs the owner. Figures sit in a light window with a hairline frame. No font file is loaded.

## The colour

The accent is the project's. The page takes the first of these that exists:

1. the `accent` of the spec;
2. the [`theme`](/references/configuration/#common-theme) of the project. `vulcan project sync` copies it into `.agents/local/vulcan.manifest.json`, and the generator reads that file. When that file is missing, or cannot be read as a small regular file, the generator reads `.agents/atlas.manifest.json` instead. A theme that holds only resolved tokens gives the accent of its preset. A manifest that is not valid JSON, or a theme without a usable hex accent, prints a warning and uses the default colour;
3. the `venizia` preset.

A page about another project gives `accent` (and `accentDark`, `accentText`) in its spec. The colours of the states (done, waiting, blocked) are fixed and separate from the accent, and every state also has an icon and a word.

## Words and language

The page takes the language of your [profile](/references/commands/profile) (`vulcan page new` reads it), else English. A spec cannot choose the language. The words of the page are bundled in English and Vietnamese. For any other language, a spec replaces any word through a `chrome` object, so the [`visualize-work` skill](/references/skills) writes them in your language.

## Exit codes

`0` on success.

`1` when:

- no spec file is named, the path is not a file, or the file cannot be read;
- the spec is not valid JSON or not renderable. Then nothing is written and every problem is listed;
- `--out` is given without a name, with a value that starts with a dash, or given twice;
- nothing is left of the name after cleaning;
- the page cannot be written;
- `.agents/local/` is missing, a symlink, or outside the project: run `vulcan project sync` first;
- the prototypes folder is a symlink or not a folder.
