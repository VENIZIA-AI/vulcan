import { buildRepositoryServer } from '../helpers/server.helper.ts';
import { afterAll, expect, test, afterEach, beforeEach } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

const ROOT = mkdtempSync(join(tmpdir(), 'atlas-repo-releases-'));

afterAll(() => {
  return rmSync(ROOT, { recursive: true, force: true });
});

const git = (args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd: ROOT,
    stdio: 'ignore',
  });
};

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

test('repo mode answers changes from git: tags and declared changelogs, no release table', async () => {
  mkdirSync(join(ROOT, '.agents/knowledge'), { recursive: true });
  mkdirSync(join(ROOT, 'changes'));
  writeFileSync(
    join(ROOT, '.agents/vulcan.manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      name: 'acme',
      packages: [{ name: '@acme/core', dir: 'core', aliases: [], retired: false }],
      knowledge: { bundle: '.agents/knowledge', changelogs: 'changes' },
      release: { tagPattern: '<dir>-v<version>' },
    }),
  );
  git(['init', '-q', '-b', 'develop']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'init']);
  git(['tag', 'core-v1.0.0']);
  writeFileSync(
    join(ROOT, 'changes/2026-01-02-faster.md'),
    "---\ntitle: Faster\npackages: ['@acme/core']\n---\n\nThe core is faster.\n",
  );
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'docs: faster']);
  git(['tag', 'core-v1.1.0']);

  const transport = buildRepositoryServer({ root: ROOT, version: '0.0.0' });
  const result2 = await transport.handleLine({
    line: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'changes', arguments: { package: 'core', from: '1.0.0', to: '1.1.0' } },
    }),
  });
  const reply = JSON.parse(result2 ?? 'null');
  const payload = JSON.parse(reply.result?.content?.[0]?.text ?? '{}');

  expect(reply.error).toBeUndefined();
  expect(payload.package).toBe('@acme/core');
  expect(
    payload.entries.map((entry: { id: string }) => {
      return entry.id;
    }),
  ).toEqual(['changelog:2026-01-02-faster']);
});

test('repo mode with no tag the pattern reads says so on version and changes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-repo-untagged-'));

  try {
    mkdirSync(join(root, '.agents/knowledge'), { recursive: true });
    writeFileSync(
      join(root, '.agents/vulcan.manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        name: 'acme',
        packages: [{ name: '@acme/core', dir: 'core', aliases: [], retired: false }],
        release: { tagPattern: 'v<version>' },
      }),
    );
    execFileSync('git', ['init', '-q', '-b', 'develop'], { cwd: root, stdio: 'ignore' });

    const transport = buildRepositoryServer({ root, version: '0.0.0' });

    const call = async (opts: { name: string; arguments: object }) => {
      const line = await transport.handleLine({
        line: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: opts }),
      });

      return JSON.parse(line ?? 'null');
    };

    const result = await call({ name: 'version', arguments: {} });
    expect(result.error.message).toBe(
      "no releases: no tag matches v<version> in this ref's history",
    );
    const result2 = await call({ name: 'changes', arguments: {} });
    expect(result2.error.message).toBe(
      "no releases: no tag matches v<version> in this ref's history",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  stderr.claim({
    parts: [
      '[Transport-callTool] Tool call failed | tool: version |',
      "no releases: no tag matches v<version> in this ref's history",
    ],
  });
  stderr.claim({
    parts: [
      '[Transport-callTool] Tool call failed | tool: changes |',
      "no releases: no tag matches v<version> in this ref's history",
    ],
  });
});

/** A tagged repository whose manifest declares `changelogs` (or not), served in repo mode. */
const changesErrorOf = async (opts: { changelogs?: string }): Promise<string> => {
  const root = mkdtempSync(join(tmpdir(), 'atlas-repo-no-changelogs-'));

  try {
    mkdirSync(join(root, '.agents/knowledge'), { recursive: true });
    writeFileSync(
      join(root, '.agents/vulcan.manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        name: 'acme',
        packages: [{ name: '@acme/core', dir: 'core', aliases: [], retired: false }],
        knowledge: {
          bundle: '.agents/knowledge',
          ...(opts.changelogs === undefined ? {} : { changelogs: opts.changelogs }),
        },
        release: { tagPattern: '<dir>-v<version>' },
      }),
    );

    const run = (args: string[]): void => {
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: root,
        stdio: 'ignore',
      });
    };

    run(['init', '-q', '-b', 'develop']);
    run(['add', '-A']);
    run(['commit', '-q', '-m', 'init']);
    run(['tag', 'core-v1.0.0']);

    const transport = buildRepositoryServer({ root, version: '0.0.0' });
    const result = await transport.handleLine({
      line: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'changes', arguments: {} },
      }),
    });
    const reply = JSON.parse(result ?? 'null');

    return reply.error?.message ?? '';
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test('changes with no changelog directory declared names the field and the expected layout', async () => {
  const result = await changesErrorOf({});
  expect(result).toBe(
    'no dated changelog entries: the manifest declares no changelog directory - set knowledge.changelogs; ' +
      'atlas reads files named YYYY-MM-DD-<slug>.md from it, each with `packages: [<npm name>, ...]` frontmatter',
  );

  stderr.claim({
    parts: [
      '[Transport-callTool] Tool call failed | tool: changes |',
      'the manifest declares no changelog directory - set knowledge.changelogs',
    ],
  });
});

test('changes with an empty changelog directory names that directory and the expected layout', async () => {
  const result = await changesErrorOf({ changelogs: 'docs/changes' });
  expect(result).toBe(
    'no dated changelog entries in docs/changes - ' +
      'atlas reads files named YYYY-MM-DD-<slug>.md from it, each with `packages: [<npm name>, ...]` frontmatter',
  );

  stderr.claim({
    parts: [
      '[Transport-callTool] Tool call failed | tool: changes |',
      'no dated changelog entries in docs/changes',
    ],
  });
});
