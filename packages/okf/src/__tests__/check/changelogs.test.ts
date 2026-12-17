import { afterAll, afterEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ChangelogCheck } from '../../check/changelogs.ts';
import { clearProjectConfig, useProjectConfig } from '../helpers/project.helper.ts';

afterEach(clearProjectConfig);

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
});

const PACKAGES = [
  { dir: 'kernel', name: '@acme/kernel', aliases: [], retired: false },
  { dir: 'old', name: '@acme/old', aliases: [], retired: true },
];

/** A project with a `changes/` directory holding `entries`, its tags in a git repository. */
const project = (opts: {
  entries: Record<string, string>;
  tags?: string[];
  atlas?: Record<string, unknown>;
}): void => {
  const root = mkdtempSync(join(tmpdir(), 'okf-changelogs-'));

  roots.push(root);
  mkdirSync(join(root, 'changes'));

  const entryFiles = Object.entries(opts.entries);

  for (const [file, text] of entryFiles) {
    mkdirSync(dirname(join(root, 'changes', file)), { recursive: true });
    writeFileSync(join(root, 'changes', file), text);
  }

  const git = (args: string[]): void => {
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  };

  git(['init', '-q']);
  git(['commit', '-q', '--allow-empty', '-m', 'init']);

  for (const tag of opts.tags ?? []) {
    git(['tag', tag]);
  }

  useProjectConfig({
    root,
    config: {
      packages: PACKAGES,
      knowledge: { changelogs: 'changes' },
      atlas: opts.atlas ?? {},
    },
  });
};

const entry = (opts: { frontmatter: string }): string => {
  return `---\ntitle: A change\n${opts.frontmatter}\n---\n\nThe change.\n`;
};

test('every dated entry declaring known npm names, retired ones included, passes', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({ frontmatter: "packages: ['@acme/kernel']" }),
      '2026-01-02-b.md': entry({ frontmatter: "packages: ['@acme/old', '@acme/kernel']" }),
      'index.md': '# Changelogs\n',
      'template.md': '---\ntitle: Template\n---\n',
    },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([]);
});

test('an entry without packages fails, saying what to add (positive control)', () => {
  project({ entries: { '2026-01-01-a.md': entry({ frontmatter: 'kind: fix' }) } });

  expect(ChangelogCheck.collectProblems()).toEqual([
    'changelog: changes/2026-01-01-a.md declares no packages - add `packages: [<npm name>, ...]` to its frontmatter (`packages: []` for an entry about no package)',
  ]);
});

test('an explicit empty list is an entry about no package - repository tooling - and passes', () => {
  project({ entries: { '2026-01-01-a.md': entry({ frontmatter: 'packages: []' }) } });

  expect(ChangelogCheck.collectProblems()).toEqual([]);
});

test('a CRLF entry is read like any other', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({ frontmatter: "packages: ['@acme/kernel']" }).replace(
        /\n/g,
        '\r\n',
      ),
    },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([]);
});

test('an entry whose fence lines end in spaces is read', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({ frontmatter: "packages: ['@acme/kernel']" }).replace(
        /^---$/gm,
        '--- ',
      ),
    },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([]);
});

test.each(['---x', '----'])('a line %s does not close the block of an entry', (line) => {
  project({ entries: { '2026-01-01-a.md': `---\npackages: ['@acme/kernel']\n${line}\n` } });

  expect(ChangelogCheck.collectProblems()).toEqual([
    'changelog: changes/2026-01-01-a.md declares no packages - add `packages: [<npm name>, ...]` to its frontmatter (`packages: []` for an entry about no package)',
  ]);
});

test('an unknown name fails, naming it (positive control)', () => {
  project({ entries: { '2026-01-01-a.md': entry({ frontmatter: "packages: ['kernel']" }) } });

  expect(ChangelogCheck.collectProblems()).toEqual([
    "changelog: changes/2026-01-01-a.md names 'kernel', not a declared package's npm name",
  ]);
});

test('a release override must name a tag that exists', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@1.0.0'",
      }),
      '2026-01-02-b.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@9.9.9'",
      }),
    },
    tags: ['kernel-v1.0.0'],
  });

  expect(ChangelogCheck.collectProblems()).toEqual([
    "changelog: changes/2026-01-02-b.md: release '@acme/kernel@9.9.9' names no tag (kernel-v9.9.9)",
  ]);
});

test('no changelog directory declared: nothing to check', () => {
  useProjectConfig({ root: tmpdir(), config: { packages: PACKAGES } });

  expect(ChangelogCheck.collectProblems()).toEqual([]);
});

test('a malformed frontmatter is a problem naming its file, and the other entries are still checked', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({ frontmatter: 'packages: [unclosed' }),
      '2026-01-02-b.md': entry({ frontmatter: "packages: ['kernel']" }),
    },
  });

  const problems = ChangelogCheck.collectProblems();

  expect(problems).toHaveLength(2);
  expect(problems[0]).toStartWith(
    'changelog: changes/2026-01-01-a.md: the frontmatter is not valid YAML (',
  );
  expect(problems[1]).toBe(
    "changelog: changes/2026-01-02-b.md names 'kernel', not a declared package's npm name",
  );
});

test('a missing dated tag is named with its date spelled out, never a raw <date>', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@9.9.9'",
      }),
    },
  });
  useProjectConfig({
    root: roots[roots.length - 1],
    config: {
      packages: PACKAGES,
      knowledge: { changelogs: 'changes' },
      atlas: { tagPattern: '<dir>-v<version>-<date>' },
    },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([
    "changelog: changes/2026-01-01-a.md: release '@acme/kernel@9.9.9' names no tag (kernel-v9.9.9-YYYY-MM-DD)",
  ]);
});

test('a release override is satisfied by a tag of a legacy template, and the message names the current one', () => {
  project({
    entries: {
      '2026-01-01-a.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@1.0.0'",
      }),
      '2026-01-02-b.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@2.0.0'",
      }),
      '2026-01-03-c.md': entry({
        frontmatter: "packages: ['@acme/kernel']\nrelease: '@acme/kernel@9.9.9'",
      }),
    },
    tags: ['v1.0.0', 'acme-v2.0.0'],
    atlas: { tagPattern: 'acme-v<version>', legacyTagPatterns: ['v<version>'] },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([
    "changelog: changes/2026-01-03-c.md: release '@acme/kernel@9.9.9' names no tag (acme-v9.9.9)",
  ]);
});

test('a version folder log.md is checked like a dated entry, named as <X.Y.Z>/log.md', () => {
  project({
    entries: {
      '0.4.8/log.md': entry({ frontmatter: "packages: ['@acme/kernel']" }),
      '0.4.9/log.md': entry({ frontmatter: 'kind: fix' }),
      '0.4.10/log.md': entry({ frontmatter: "packages: ['kernel']" }),
      '0.4.11/migration.yaml': 'steps: []\n',
      'notes/log.md': entry({ frontmatter: 'kind: fix' }),
    },
  });

  expect(ChangelogCheck.collectProblems()).toEqual([
    "changelog: changes/0.4.10/log.md names 'kernel', not a declared package's npm name",
    'changelog: changes/0.4.9/log.md declares no packages - add `packages: [<npm name>, ...]` to its frontmatter (`packages: []` for an entry about no package)',
  ]);
});
