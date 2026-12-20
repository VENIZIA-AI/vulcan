---
title: vulcan page new
description: Make one small static HTML page - a status, a flow, a comparison, an explainer, findings with charts - from a JSON spec, in a folder inside the project, with a slide mode. Nothing is published.
---

# vulcan page new

`vulcan page new <spec.json>` turns a JSON file, called a spec, into one self-contained HTML page. It writes the page to `.agents/local/prototypes/<name>.html`, a folder inside the project. Run it from the project root: the command uses the current folder. Use it when a reader should understand in one look: a status or a handoff, how something flows or is built, options compared with a pick, a brainstorm, an explanation, a timeline, findings with charts, or a decision record. The page is built to load nothing from the network and to use no font file, icon font or image. It is never published; you open the file.

The page's name comes from the spec's file name, or from `--out`. Either way the name is cleaned the same way: any folder part and the extension are dropped, letters become lowercase, each run of other characters becomes one dash, the name is cut to 64 characters, and leading and trailing dashes are removed. When nothing is left after that, the command exits with 1.

| Command | What it does |
|---|---|
| `vulcan page new <spec.json>` | Renders the page; the name is the spec's file name, cleaned as above |
| `vulcan page new <spec.json> --out <name>` | Names the page yourself; the name is cleaned the same way (lowercase letters, digits, dashes) |
| `vulcan page schema` | Prints the spec's JSON Schema; no project is needed |

## What it checks

The command validates the spec before it writes anything. It checks the shape, the limits, that ids are unique, that every arrow, step and link points at a box, that there is one box per cell, that scores match their criteria, and that chart values match their labels. It is built to escape the text of the spec. It also adds a policy that allows only the page's own style and script.

Size is checked too. A page over 80 KB gets a warning. A page over 150 KB is refused. A typical page is 30 to 60 KB, most of it the page's own style.

Before writing, a last check scans the markup for a fixed list of tags and attributes that can load or run something, for inline styles and handlers, and for links that are neither https nor on the same page. It requires exactly one style block and two executable scripts.

The command checks the chosen accent's contrast as text, as a mark and behind text, against a set of light and dark backgrounds. It does not check every colour pair. A failed contrast check is refused, and most messages show the ratio.

A sentence of more than 30 words in the text of the spec gets a warning. Here `.`, `!`, `?`, `;` and `:` end a sentence. Code lines, links, sources, colours, the `chrome` words and decision details are not checked.

The page is written whole: a failed render never replaces the last good page.

Where the output goes: the page's path is printed on stdout. Warnings, the size of the page, the checks that ran, and the browser note go to stderr. The browser note says that **a browser check was not run here**. Looking at the page at 390 and 1280 px is the caller's job, and it is reported as done or not done.

## The kinds

A page is one column about 960 px wide. A part with a figure can be up to 1120 px wide. The parts come in a fixed order: the head, a contents line, what you need to do, the decisions, the steps, then a flow, the written sections, an architecture, a compare view, a sequence, a lifecycle, a tree, a comparison, an idea map, an explainer, a timeline, findings, grades, metrics, a before and after, a decision record, the evidence, the risks, the log, the terms, the sources and the links. See also the [`vulz-visualize` skill](/references/skills).

- **Status and handoff**: a head with the state as an icon and a word, the title, one sentence, the date and the scope. Your actions are a numbered list with no heading of their own. Each decision is a numbered card with a question, two or three options, the reason and, last, an optional detail; the recommended option is tagged, and every decision needs exactly one recommended option. The steps are one list of rows with a name, a note and an icon; a step that is not started shows its number. Done rows are muted and the next one is tinted. Background goes in `sections`: paragraphs, code, quotes and lists. In a `sections` list, more than eight items that are each 40 characters or shorter sit in two columns on a screen wider than 860 px.
- **Flow and architecture**: boxes and labelled arrows on a grid, or layers with links between boxes. A box can carry a state, shown by a colour and an icon. A flow with more than one step also names its states in the legend, when the figure is shown. Architecture boxes do not show the state word. In a flow, Play starts and pauses the arrow animation. Each step is a button that lights its boxes and arrows; pressing it again clears them, and `All steps` clears them too. There is no `Next` button for steps. Play shows only when the flow has arrows and more than one step. The architecture figure has no Play button.
- **Compare**: two ways of doing the same thing drawn as one figure. An edge only in the second way is heavy and solid with a `+`. An edge only in the first is dotted with a `-`. The legend and the narrow-screen list say the words, so colour is never the only difference. A compare with no edge that differs is refused.
- **Sources and terms**: a flow box, a flow step or a compare box can carry a `source`: `repo`, a 40-character `commit`, a `path` and, optionally, `lines`. It is shown as `repo@commit:path[:lines]` and listed once in a Sources part. A short commit is refused, and so is an absolute path. A path that starts with `~`, or contains `..`, `://` or `%`, is refused too. A `terms` list explains words the reader may not know. A term that never appears in the page is a warning; a term listed twice is refused.
- **Sequence, lifecycle and tree**: lanes for the participants with one arrow per message (a call, a reply, or a call that does not wait); states with a start, ends and the trigger on each move; a root with children nested up to four levels. Each is drawn as a figure; where the screen is too narrow for it, a list takes its place.
- **Comparison**: scores of 1 to 5 per criterion, totalled and drawn as bars, an option card each with pros and cons. The recommended option is tagged, and a comparison allows only one recommended option.
- **Idea map, explainer, timeline, decision record**: a centre with clusters of ideas; numbered steps on a rail, each with an optional small diagram; dated items on a vertical rail; the context, the options, the decision as a pull-quote and the consequences.
- **Findings**: key numbers with an optional trend line, and bar, line, donut, stack, meter and table charts drawn from the data. The page picks the form from the data. For a bar chart, three or more labels that are all dates or times make a line. Otherwise three values or fewer make a stat line. Other data makes bars. Bars are sorted largest first. With more than 8 bars, the largest 7 stay and the rest are added into `Other`. If every label starts with a number or a bound such as `<10`, the bars keep their order and are never folded. A stacked bar keeps its first 5 series and adds the rest into `Other`. A `donut` is drawn as one segmented bar, or as ranked bars when it has more than five parts. Every chart except `table` has a table view with its original data.
- **Before and after**: two columns, the lines that changed highlighted and marked `+` or `-`.

## The page

The status and the evidence tags show an icon and a word. Step rows work as described below.

On a step row you see the icon. The word is read by screen readers. A key under the list shows the words of the states the list uses, out of done, in progress, waiting, blocked and dropped. A step that is not started shows its number.

The evidence tags are verified, inferred and guess.

Light and dark follow the system, with a sun and moon switch in the top bar. The choice is remembered in the browser of the reader.

The contents line lists the parts of the page. It shows a count only for decisions, steps (done out of all), evidence and risks.

Cards in a row are laid out to share their rows, with CSS grid `subgrid` where the browser supports it: the score, the title, each criterion and each pro of one comparison card, the finding tiles, the flow steps, the idea-map branches, the charts and the terms. The comparison cards and the idea-map branches share rows only on screens wider than 620 px.

When Chrome or Chromium is available, a repository test measures this on a sample page at 390 and 1280 px. Otherwise the measurement is skipped. The command does not check your page in a browser.

The page is designed to fit a phone. A figure is drawn whole while its text stays at about 12 px or more. On a narrower screen the figure gives way to a list. A figure too wide for its column is shown as a list on every screen size, and print still shows the figure.

On a narrow screen, only the rows of the risks table become blocks, with the column names above the values. Other tables can scroll sideways inside their frame.

A page with `strip`, steps, actions or decisions is read, not presented. On any other page, **Present** turns the sections into slides. At 520 px or less the Present/Exit button is hidden. You can also start with `?present=1` on the address, and leave with Escape on a keyboard.

In slides, the arrow keys, Space, Page Up and Page Down step, and Home and End jump. The buttons at the foot only go to the previous or the next slide.

Print gives every section one after another, with the figure. With no script, in print, or with reduced motion, the final state shows.

The page uses Inter when it is installed, and system fonts when it is not, plus a monospace stack. Text sizes are mainly 28, 20, 16 and 13 px, with some others. Most corners are 4 px, and there is one accent colour. The page is built to load no font file.

## The colour

The accent is the project's. The page takes the first of these that exists:

1. the `accent` of the spec;
2. the [`theme`](/references/configuration/common#common-theme) of the project. `vulcan project sync` copies it into `.agents/local/vulcan.manifest.json`, and the generator reads that file. When that file is missing, or cannot be read as a small regular file, the generator reads `.agents/atlas.manifest.json` instead. A local manifest that can be read but holds bad JSON or no `theme` does not fall back to that second file. A theme that holds only resolved tokens gives the accent from those tokens. A manifest that is not valid JSON, or a theme without a usable hex accent, prints a warning and uses the default colour;
3. the `venizia` preset.

A page about another project gives `accent` in its spec. `accentDark` and `accentText` work only together with `accent`. Done and blocked have fixed colours. Waiting uses the accent.

## Words and language

The page takes the language of your [profile](/references/commands/profile) (`vulcan page new` reads it), else English. A spec cannot choose the language. The words of the page are bundled in English and Vietnamese. For any other language, a spec replaces words through a `chrome` object.

## Exit codes

`0` on success.

`1` when:

- no spec file is named, the path is not a file, or the file cannot be read;
- the spec is not valid JSON or not renderable. Then nothing is written. The problems found by the first check that fails are listed, and fixing them can reveal more;
- `--out` is given without a name, with a value that starts with a dash, or given twice;
- nothing is left of the name after cleaning;
- the page cannot be written;
- `.agents/local/` is missing, a symlink, or outside the project: run `vulcan project sync` first;
- the prototypes folder is a symlink or not a folder.
