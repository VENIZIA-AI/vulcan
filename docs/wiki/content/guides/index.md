---
title: Guides
description: Learn how to adopt VULCAN, set the rules and guards your coding agents follow, and explore the core concepts.
---

# Guides

VULCAN is the rules and workflow center for coding agents in your repository. Start with the setup guides, then read the core concepts you need.

<WhereToStart :items="[
  { title: 'What is VULCAN', text: 'What VULCAN offers, how mature each part is, and what it does not do.', href: '/guides/get-started/what-is-vulcan' },
  { title: 'Adopt VULCAN', text: 'Start a new monorepo or add VULCAN to an existing repository.', href: '/guides/get-started/adopt-vulcan' },
  { title: 'Your first day', text: 'Walk through sessions, guards, knowledge pages, and atlas.', href: '/guides/get-started/first-day' },
]" />

## Scenarios

Task recipes with commands in order and common fixes.

<WhereToStart :items="[
  { title: 'Start a new project', text: 'Create a monorepo with an IGNIS backend and an ARDOR frontend.', href: '/guides/scenarios/new-project' },
  { title: 'Add an app or a package', text: 'Add a backend, frontend, library, or shared package.', href: '/guides/scenarios/add-to-project' },
  { title: 'Upgrade and migrate', text: 'Move VULCAN, IGNIS, and ARDOR to newer releases.', href: '/guides/scenarios/upgrade' },
  { title: 'Use several agents', text: 'Run Claude Code, Antigravity, and omp on one set of rules.', href: '/guides/scenarios/several-agents' },
  { title: 'Track work with flows', text: 'Use flows and the board to see what runs and what waits.', href: '/guides/scenarios/board-and-flows' },
  { title: 'Atlas for a private project', text: 'Search private repositories with atlas.', href: '/guides/scenarios/private-atlas' },
  { title: 'A guard blocked a command', text: 'See why it stopped and what to do next.', href: '/guides/scenarios/guard-blocked' },
]" />

## Core concepts

<div class="guide-cards">

<a href="/guides/core-concepts/the-project-layer" class="guide-card">
<h3>The project layer</h3>
<p>Files you edit vs. adapters generated for agents.</p>
</a>

<a href="/guides/core-concepts/the-agents-folder" class="guide-card">
<h3>The .agents folder</h3>
<p>What git tracks, what stays local, and what expires.</p>
</a>

<a href="/guides/core-concepts/rules-and-slots" class="guide-card">
<h3>Rules and slots</h3>
<p>Set base-rule choices and add your own rules.</p>
</a>

<a href="/guides/core-concepts/hooks-and-guards" class="guide-card">
<h3>Hooks and guards</h3>
<p>How guard hooks ask or refuse risky commands.</p>
</a>

<a href="/guides/core-concepts/owner-and-replies" class="guide-card">
<h3>The owner and the reply shape</h3>
<p>Reply language and format for the owner.</p>
</a>

<a href="/guides/core-concepts/work-items" class="guide-card">
<h3>Work items</h3>
<p>Write a task a person can read and a fresh agent can do.</p>
</a>

<a href="/guides/core-concepts/migrate-between-releases" class="guide-card">
<h3>Migrate between releases</h3>
<p>Plan package upgrades and run codemods.</p>
</a>

<a href="/guides/core-concepts/knowledge-bundle" class="guide-card">
<h3>The knowledge bundle</h3>
<p>Project facts in Open Knowledge Format with link checks.</p>
</a>

<a href="/guides/core-concepts/atlas" class="guide-card">
<h3>Search with atlas</h3>
<p>Search docs, changelogs, and symbols over MCP.</p>
</a>

</div>

> [!TIP]
> For exact options, flags, and messages, see [References](/references/).
