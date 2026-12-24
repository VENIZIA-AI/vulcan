import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type DefaultTheme, defineConfig } from 'vitepress';
import { changelogPageData } from './theme/shared/changelog-entries.ts';
import { writeChangelogFeed } from './theme/shared/changelog-loader.ts';
import { venziaCodeTheme } from './theme/shared/code-theme.ts';
import { WikiTheme } from './theme/shared/wiki-theme.ts';

// The colours of the wiki are the project's resolved theme, as `vulcan project sync` wrote it to the committed descriptor.
const THEME = WikiTheme.read({
  manifest: new URL('../../../../.agents/atlas.manifest.json', import.meta.url).pathname,
});
const ACCENT_2 = '#c48a5a';

// The sidebars mirror IGNIS: Guides and References each have an index landing page.
const guidesSidebar: DefaultTheme.SidebarItem[] = [
  {
    text: 'Get Started',
    items: [
      { text: 'Overview', link: '/guides/' },
      { text: 'What is VULCAN', link: '/guides/get-started/what-is-vulcan' },
      { text: 'Adopt VULCAN', link: '/guides/get-started/adopt-vulcan' },
      { text: 'Your first day', link: '/guides/get-started/first-day' },
    ],
  },
  {
    text: 'Scenarios',
    items: [
      { text: 'Start a new project', link: '/guides/scenarios/new-project' },
      { text: 'Add an app or a package', link: '/guides/scenarios/add-to-project' },
      { text: 'Upgrade and migrate', link: '/guides/scenarios/upgrade' },
      { text: 'Use several agents', link: '/guides/scenarios/several-agents' },
      { text: 'Track work with flows', link: '/guides/scenarios/board-and-flows' },
      { text: 'Atlas for a private project', link: '/guides/scenarios/private-atlas' },
      { text: 'A guard blocked a command', link: '/guides/scenarios/guard-blocked' },
    ],
  },
  {
    text: 'Core Concepts',
    items: [
      { text: 'The project layer', link: '/guides/core-concepts/the-project-layer' },
      { text: 'The .agents folder', link: '/guides/core-concepts/the-agents-folder' },
      { text: 'Rules and slots', link: '/guides/core-concepts/rules-and-slots' },
      { text: 'Hooks and guards', link: '/guides/core-concepts/hooks-and-guards' },
      { text: 'The owner and the reply shape', link: '/guides/core-concepts/owner-and-replies' },
      { text: 'Work items', link: '/guides/core-concepts/work-items' },
      { text: 'Migrate between releases', link: '/guides/core-concepts/migrate-between-releases' },
      { text: 'The knowledge bundle', link: '/guides/core-concepts/knowledge-bundle' },
      { text: 'Atlas', link: '/guides/core-concepts/atlas' },
    ],
  },
];

const referencesSidebar: DefaultTheme.SidebarItem[] = [
  {
    text: 'References',
    items: [
      { text: 'Overview', link: '/references/' },
      { text: 'Presets', link: '/references/presets' },
      { text: 'Interactive prompts', link: '/references/prompts' },
      { text: 'Coding agents', link: '/references/agents' },
      { text: 'Shipped skills', link: '/references/skills' },
    ],
  },
  {
    text: 'Configuration',
    items: [
      { text: 'Overview', link: '/references/configuration/' },
      { text: 'project', link: '/references/configuration/project' },
      { text: 'agent', link: '/references/configuration/agent' },
      { text: 'guard', link: '/references/configuration/guard' },
      { text: 'board', link: '/references/configuration/board' },
      { text: 'knowledge', link: '/references/configuration/knowledge' },
      { text: 'check', link: '/references/configuration/check' },
      { text: 'common', link: '/references/configuration/common' },
    ],
  },
  {
    text: 'Commands',
    items: [
      { text: 'Overview', link: '/references/commands/' },
      { text: 'init', link: '/references/commands/init' },
      { text: 'add', link: '/references/commands/add' },
      { text: 'sync', link: '/references/commands/sync' },
      { text: 'upgrade', link: '/references/commands/upgrade' },
      { text: 'make targets', link: '/references/commands/make-targets' },
      { text: 'agents', link: '/references/commands/agents' },
      { text: 'doctor', link: '/references/commands/doctor' },
      { text: 'doctor project checks', link: '/references/commands/doctor/project-checks' },
      { text: 'doctor runtime checks', link: '/references/commands/doctor/runtime-checks' },
      {
        text: 'doctor repo hygiene checks',
        link: '/references/commands/doctor/repo-hygiene-checks',
      },
      { text: 'commit-check', link: '/references/commands/commit-check' },
      { text: 'event', link: '/references/commands/event' },
      { text: 'event commands', link: '/references/commands/event/commands' },
      { text: 'event hooks', link: '/references/commands/event/hooks' },
      { text: 'flow', link: '/references/commands/flow' },
      { text: 'board', link: '/references/commands/board' },
      { text: 'config', link: '/references/commands/config' },
      { text: 'clean', link: '/references/commands/clean' },
      { text: 'changelog', link: '/references/commands/changelog' },
      { text: 'migrate', link: '/references/commands/migrate' },
      { text: 'rules', link: '/references/commands/rules' },
      { text: 'runners', link: '/references/commands/runners' },
      { text: 'layout', link: '/references/commands/layout' },
      { text: 'codemod', link: '/references/commands/codemod' },
      { text: 'preset', link: '/references/commands/preset' },
      { text: 'profile', link: '/references/commands/profile' },
      { text: 'visualize', link: '/references/commands/visualize' },
    ],
  },
  {
    text: 'Rules',
    items: [
      { text: 'Overview', link: '/references/rules' },
      { text: 'Base rules', link: '/references/rules/base-rules' },
      { text: 'Rule packs', link: '/references/rules/packs' },
      { text: 'Rule slots', link: '/references/rules/slots' },
    ],
  },
  {
    text: 'Hooks',
    items: [
      { text: 'Overview', link: '/references/hooks/' },
      { text: 'guard-git', link: '/references/hooks/guard-git' },
      { text: 'guard-writes', link: '/references/hooks/guard-writes' },
      { text: 'guard-outside', link: '/references/hooks/guard-outside' },
      {
        text: 'What the guards do not stop',
        link: '/references/hooks/what-the-guards-do-not-stop',
      },
      { text: 'Hooks on other agents', link: '/references/hooks/other-agents' },
    ],
  },
  {
    text: 'okf',
    items: [
      { text: 'Overview', link: '/references/okf/' },
      { text: 'Renderers and coverage', link: '/references/okf/renderers' },
    ],
  },
  {
    text: 'atlas',
    items: [
      { text: 'Overview', link: '/references/atlas/' },
      { text: 'Server', link: '/references/atlas/server' },
      { text: 'Tools', link: '/references/atlas/tools' },
      { text: 'Sources', link: '/references/atlas/sources' },
      { text: 'Atlas API commands', link: '/references/atlas/api-reference' },
      { text: 'Prebuilt index', link: '/references/atlas/prebuilt-index' },
    ],
  },
];

/** Removed pages, by the file their old address served, to the page that holds the content now. */
const REDIRECTS: Record<string, string> = {
  '/guides/scenarios/adopt-repository.html':
    '/guides/get-started/adopt-vulcan#adopt-an-existing-project',
  '/references/commands/okf-and-atlas.html': '/references/commands/#okf-and-atlas',
};

/** Writes a page at each removed address that sends the reader on; GitHub Pages has no server redirects. */
const writeRedirects = (opts: { outDir: string }) => {
  for (const [from, to] of Object.entries(REDIRECTS)) {
    const file = join(opts.outDir, from);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><title>Page moved</title><meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${to}"><a href="${to}">This page moved</a>\n`,
    );
  }
};

export default defineConfig({
  // Served at the root of vulcan.venizia.ai.
  base: '/',
  appearance: 'dark',
  markdown: {
    // The code windows are dark in both themes (theme/shared/tokens.css), so one dark theme serves both: the
    // shared theme built from the accent on dark of the manifest theme (the value of --accent-on-dark).
    theme: venziaCodeTheme({ accent: THEME.dark.accent ?? '' }),
  },
  srcDir: '../content',
  // A version folder keeps its page as changelogs/<X.Y.Z>/log.md; the site serves it at /changelogs/<X.Y.Z>.
  // The upgrade guide of a version is the dynamic route changelogs/upgrade/[version].md, served at /changelogs/<X.Y.Z>/upgrade.
  rewrites: {
    'changelogs/:version/log.md': 'changelogs/:version.md',
    'changelogs/upgrade/:version.md': 'changelogs/:version/upgrade.md',
  },
  transformPageData: (pageData) => changelogPageData({ pageData }),
  outDir: './.vitepress/dist',
  title: 'VULCAN',
  description: 'The agentic-coding toolkit for VENIZIA projects',
  cleanUrls: true,
  // The frozen changelog of 0.5.0 keeps the address `event` had before it became a folder page; the host answers it with a redirect to
  // `/references/commands/event/`, so readers arrive. The one address is named, so every other dead link still fails the build.
  ignoreDeadLinks: ['/references/commands/event'],
  // The changelog feed (RSS 2.0) is written next to the pages; the changelog has no sidebar, its index is the way in.
  buildEnd: async (config) => {
    writeRedirects({ outDir: config.outDir });

    await writeChangelogFeed({
      outDir: config.outDir,
      site: {
        title: 'VULCAN changelog',
        description: 'What changed in VULCAN, who is affected and what to do about it.',
        siteUrl: 'https://vulcan.venizia.ai',
      },
    });
  },
  head: [
    [
      'link',
      {
        rel: 'alternate',
        type: 'application/rss+xml',
        title: 'VULCAN changelog',
        href: '/changelog.xml',
      },
    ],
    WikiTheme.head({ theme: THEME, accent2: ACCENT_2 }),
    // The home page and its terminal hide their reveal states only under this class, set before first paint.
    ['script', {}, "document.documentElement.classList.add('js');"],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/logo.svg' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }],
    ['link', { rel: 'manifest', href: '/site.webmanifest' }],
    ['meta', { name: 'theme-color', content: '#E8930A' }],
    // Open Graph
    ['meta', { property: 'og:type', content: 'website' }],
    [
      'meta',
      { property: 'og:title', content: 'VULCAN - The agentic-coding toolkit for VENIZIA projects' },
    ],
    [
      'meta',
      {
        property: 'og:description',
        content:
          'Rules, hooks, a knowledge bundle and a search server for your coding agent, from one config file and one pinned devDependency.',
      },
    ],
    ['meta', { property: 'og:url', content: 'https://vulcan.venizia.ai/' }],
    // Twitter / X card
    ['meta', { name: 'twitter:card', content: 'summary' }],
    [
      'meta',
      {
        name: 'twitter:title',
        content: 'VULCAN - The agentic-coding toolkit for VENIZIA projects',
      },
    ],
    [
      'meta',
      {
        name: 'twitter:description',
        content:
          'Rules, hooks, a knowledge bundle and a search server for your coding agent, from one config file and one pinned devDependency.',
      },
    ],
  ],
  lastUpdated: true,
  themeConfig: {
    // The page a Breaking item of a version points to; the changelog page of a version shows the link.
    migrateGuide: '/guides/core-concepts/migrate-between-releases',
    logo: '/logo.svg',
    nav: [
      { text: 'Guide', link: '/guides/', activeMatch: '/guides/' },
      { text: 'References', link: '/references/', activeMatch: '/references/' },
      { text: 'Changelog', link: '/changelogs/', activeMatch: '/changelogs/' },
    ],
    sidebar: {
      '/guides/': guidesSidebar,
      '/references/': referencesSidebar,
    },
    outline: {
      level: [2, 3],
      label: 'On this page',
    },
    // The Venizia wordmark and the venizia.ai link are in the top bar (theme/shared/SiteBrand.vue, VeniziaLink.vue).
    socialLinks: [{ icon: 'github', link: 'https://github.com/VENIZIA-AI/vulcan' }],
    editLink: {
      pattern: 'https://github.com/VENIZIA-AI/vulcan/edit/develop/docs/wiki/content/:path',
      text: 'Edit this page on GitHub',
    },
    docFooter: {
      prev: 'Previous page',
      next: 'Next page',
    },
    darkModeSwitchLabel: 'Appearance',
    sidebarMenuLabel: 'Menu',
    returnToTopLabel: 'Return to top',
  },
});
