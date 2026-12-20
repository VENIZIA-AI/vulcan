---
title: Guides
description: Learn how to adopt VULCAN, set the rules and guards your coding agents follow, and explore the core concepts.
---

# Guides

VULCAN is the rules and workflow center for coding agents in your repository. Start with the setup guides, then read the core concepts you need.

<WhereToStart :items="[
  { title: 'What is VULCAN', text: 'See what VULCAN offers today, how mature each part is, and what it does not do.', href: '/guides/get-started/what-is-vulcan' },
  { title: 'Adopt VULCAN', text: 'Start a new monorepo or add VULCAN to an existing repository and verify with doctor.', href: '/guides/get-started/adopt-vulcan' },
  { title: 'Your first day', text: 'Practice starting agent sessions, testing guards, and querying atlas.', href: '/guides/get-started/first-day' },
]" />

## Scenarios

One page per task: commands in order, expected output, and common fixes.

<WhereToStart :items="[
  { title: 'Start a new project', text: 'Create a monorepo with an IGNIS backend and an ARDOR frontend.', href: '/guides/scenarios/new-project' },
  { title: 'Add an app or a package', text: 'Add a backend, a frontend, a library or a shared package.', href: '/guides/scenarios/add-to-project' },
  { title: 'Adopt an existing repository', text: 'Add VULCAN to a repository you already have.', href: '/guides/scenarios/adopt-repository' },
  { title: 'Upgrade and migrate', text: 'Move VULCAN, IGNIS and ARDOR to newer releases.', href: '/guides/scenarios/upgrade' },
  { title: 'Use several agents', text: 'Run Claude Code, Antigravity and omp on the same rules.', href: '/guides/scenarios/several-agents' },
  { title: 'Track work with flows', text: 'Use flows and the board to see what runs and what waits for you.', href: '/guides/scenarios/board-and-flows' },
  { title: 'Atlas for a private project', text: 'Search your private repositories with atlas.', href: '/guides/scenarios/private-atlas' },
  { title: 'A guard blocked a command', text: 'See why it stopped and what to do next.', href: '/guides/scenarios/guard-blocked' },
]" />

## Core concepts

<div class="guide-cards">

<a href="/guides/core-concepts/the-project-layer" class="guide-card">
<h3>The project layer</h3>
<p>Tell the difference between files you write and adapters generated for your agents.</p>
</a>

<a href="/guides/core-concepts/the-agents-folder" class="guide-card">
<h3>The .agents folder</h3>
<p>What lives in .agents, what git tracks, what stays local, and what expires.</p>
</a>

<a href="/guides/core-concepts/rules-and-slots" class="guide-card">
<h3>Rules and slots</h3>
<p>Choose an option where a base rule leaves the choice to your project, and add your own rules.</p>
</a>

<a href="/guides/core-concepts/hooks-and-guards" class="guide-card">
<h3>Hooks and guards</h3>
<p>How guard hooks ask or refuse risky commands and which agents run them.</p>
</a>

<a href="/guides/core-concepts/owner-and-replies" class="guide-card">
<h3>The owner and the reply shape</h3>
<p>Set reply language and format for the owner while keeping plain output for other agents.</p>
</a>

<a href="/guides/core-concepts/work-items" class="guide-card">
<h3>Work items</h3>
<p>Write a unit of work a person can read and a fresh agent can do.</p>
</a>

<a href="/guides/core-concepts/migrate-between-releases" class="guide-card">
<h3>Migrate between releases</h3>
<p>Plan what your app must change to move a package to another version, and run the codemods.</p>
</a>

<a href="/guides/core-concepts/knowledge-bundle" class="guide-card">
<h3>The knowledge bundle</h3>
<p>Structure project facts in Open Knowledge Format and validate links.</p>
</a>

<a href="/guides/core-concepts/atlas" class="guide-card">
<h3>Search with atlas</h3>
<p>Serve searchable project documentation and symbols over MCP.</p>
</a>

</div>

> [!TIP]
> Looking for an exact option or message? Check [References](/references/) for configuration schemas, command flags, and messages.
