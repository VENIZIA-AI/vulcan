---
title: Guides
description: Learn how to adopt VULCAN, set the rules and guards your coding agents follow, and explore the core concepts.
---

# Guides

VULCAN is the rules and workflow centre for the coding agents in your repository. These guides show you how to adopt it and explain what each part does. Start with the setup path to install it, then read the core concepts you need.

<WhereToStart :items="[
  { title: 'What is VULCAN', text: 'See what VULCAN offers today, how mature each part is, and what it does not do.', href: '/guides/get-started/what-is-vulcan' },
  { title: 'Adopt VULCAN', text: 'Add VULCAN to an existing repository and verify the setup.', href: '/guides/get-started/adopt-vulcan' },
  { title: 'Your first day', text: 'Practice starting agent sessions, testing guards, and querying atlas.', href: '/guides/get-started/first-day' },
]" />

## Core concepts

<div class="guide-cards">

<a href="/guides/core-concepts/the-project-layer" class="guide-card">
<h3>The project layer</h3>
<p>Tell the difference between files you write yourself and adapters generated for your agents.</p>
</a>

<a href="/guides/core-concepts/rules-and-slots" class="guide-card">
<h3>Rules and slots</h3>
<p>Choose an option where a base rule leaves the choice to your project, and add your own rules.</p>
</a>

<a href="/guides/core-concepts/hooks-and-guards" class="guide-card">
<h3>Hooks and guards</h3>
<p>Make the agent ask before a database write or deploy command that VULCAN lists, refuse a force-push to <code>develop</code> or <code>main</code>, ask before any other force-push, and see which agents run the guards.</p>
</a>

<a href="/guides/core-concepts/owner-and-replies" class="guide-card">
<h3>The owner and the reply shape</h3>
<p>Tell the agent to answer in a fixed shape and your language, and let another agent get the plain format.</p>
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

## Learning Roadmap

<div class="roadmap">

<div class="roadmap-stage">
<div class="stage-header">
<span class="stage-num">1</span>
<h4>Understand it</h4>
</div>
<p><a href="/guides/get-started/what-is-vulcan">What is VULCAN</a></p>
<span class="stage-desc">Learn what VULCAN provides and how its packages fit together.</span>
</div>

<div class="roadmap-stage">
<div class="stage-header">
<span class="stage-num">2</span>
<h4>Set it up</h4>
</div>
<p><a href="/guides/get-started/adopt-vulcan">Adopt VULCAN</a> then <a href="/guides/get-started/first-day">Your first day</a></p>
<span class="stage-desc">Install VULCAN in your repository and complete your first agent session.</span>
</div>

<div class="roadmap-stage">
<div class="stage-header">
<span class="stage-num">3</span>
<h4>Know the parts</h4>
</div>
<p><a href="/guides/core-concepts/the-project-layer">The project layer</a> - <a href="/guides/core-concepts/rules-and-slots">Rules and slots</a> - <a href="/guides/core-concepts/hooks-and-guards">Hooks and guards</a> - <a href="/guides/core-concepts/owner-and-replies">The owner and the reply shape</a> - <a href="/guides/core-concepts/work-items">Work items</a> - <a href="/guides/core-concepts/migrate-between-releases">Migrate between releases</a> - <a href="/guides/core-concepts/knowledge-bundle">The knowledge bundle</a> - <a href="/guides/core-concepts/atlas">atlas</a></p>
<span class="stage-desc">Learn what each part does and which files it touches.</span>
</div>

<div class="roadmap-stage">
<div class="stage-header">
<span class="stage-num">4</span>
<h4>Look things up</h4>
</div>
<p><a href="/references/">References</a> then <a href="/references/commands/doctor">vulcan project doctor</a></p>
<span class="stage-desc">Look up configuration keys, command options, and contract verification checks.</span>
</div>

</div>

> [!TIP]
> Looking for an exact option or message? Check [References](/references/) for configuration schemas, command flags, and messages.
