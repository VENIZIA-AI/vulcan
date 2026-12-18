import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { SourcesServer } from '#src/server/index';
import { SourceResolver } from '#src/sources/index';
import {
  commitAll,
  git,
  makeSourceRepository,
  makeTempDirectory,
  NO_REGISTRY,
  SOURCE_MANIFEST,
  TEMP_DIRECTORIES,
  writeSourceFile,
} from './source-repo.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';
import { SymbolFetches } from './symbol-fetches.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

afterAll(() => {
  for (const directory of TEMP_DIRECTORIES) {
    rmSync(directory, { recursive: true, force: true });
  }
});

let cacheDir: string;

beforeEach(() => {
  cacheDir = makeTempDirectory({ prefix: 'atlas-cache-' });
  process.env.VULCAN_NPM_REGISTRY = NO_REGISTRY;
});

afterEach(() => {
  delete process.env.VULCAN_NPM_REGISTRY;
});

/** A project of its own: a manifest and one concept, served live. */
const makeConsumer = (): string => {
  const work = makeTempDirectory({ prefix: 'atlas-consumer-' });

  writeSourceFile({
    work,
    path: '.agents/vulcan.manifest.json',
    text: SOURCE_MANIFEST.replace('"name": "src"', '"name": "own"'),
  });
  writeSourceFile({
    work,
    path: '.agents/knowledge/overview/lighthouse.md',
    text: '---\ntype: Concept\ntitle: Lighthouse\ndescription: The lighthouse.\n---\n\nThe lighthouse keeper starts the kernel.\n',
  });

  return work;
};

/** A source that exists but has not adopted VULCAN yet: no committed manifest. */
const makeUnadoptedSource = (): string => {
  const bare = join(makeTempDirectory({ prefix: 'atlas-unadopted-bare-' }), 'source.git');
  const work = makeTempDirectory({ prefix: 'atlas-unadopted-work-' });

  mkdirSync(bare);
  git({ cwd: bare, args: ['init', '-q', '--bare', '-b', 'develop'] });
  git({ cwd: work, args: ['init', '-q', '-b', 'develop'] });
  writeSourceFile({ work, path: 'README.md', text: '# not yet\n' });
  commitAll({ work, message: 'chore: start' });
  git({ cwd: work, args: ['push', '-q', bare, 'develop'] });

  return `file://${bare}`;
};

let fetches: SymbolFetches;

beforeEach(() => {
  fetches = SymbolFetches.watch();
});

afterEach(() => {
  fetches.restore();
});

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

test('a source that cannot be served is reported; the project and the other sources are still served', async () => {
  const cwd = makeConsumer();
  const { resolved, unavailable } = await SourceResolver.resolveServable({
    cwd,
    cacheDir,
    sources: [
      { name: 'unadopted', repo: makeUnadoptedSource(), ref: 'develop' },
      { name: 'gone', repo: `file://${join(cwd, 'no-such.git')}`, ref: 'develop' },
    ],
  });

  expect(
    resolved.map((source) => {
      return source.name;
    }),
  ).toEqual(['own']);
  expect(
    unavailable.map((entry) => {
      return entry.source.name;
    }),
  ).toEqual(['unadopted', 'gone']);
  expect(unavailable[0].reason).toContain('.agents/atlas.manifest.json');

  const server = SourcesServer.build({ sources: resolved, unavailable, cwd, version: '0.0.0' });

  const call = async (opts: { method: string; params: object }) => {
    const line = await server.handleLine({
      line: JSON.stringify({ jsonrpc: '2.0', id: 1, ...opts }),
    });

    return JSON.parse(line ?? 'null');
  };

  const initialized = await call({ method: 'initialize', params: {} });
  const searched = await call({
    method: 'tools/call',
    params: { name: 'search', arguments: { query: 'lighthouse keeper' } },
  });

  // The name never depends on which sources the network let through.
  expect(initialized.result.serverInfo.name).toBe('own-atlas');
  expect(initialized.result.instructions).toContain('- unadopted: UNAVAILABLE');
  expect(initialized.result.instructions).toContain('- gone: UNAVAILABLE');
  expect(JSON.stringify(searched.result)).toContain('okf:overview/lighthouse.md');

  stderr.claim({
    parts: [
      '[GitRepository.lsRemote] the remote could not be asked',
      "/no-such.git' does not appear to be a git repository",
    ],
  });
});

test('a project served with a reachable source keeps its own name', async () => {
  const cwd = makeConsumer();
  const source = makeSourceRepository();
  const { resolved } = await SourceResolver.resolveServable({
    cwd,
    cacheDir,
    sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
  });
  const server = SourcesServer.build({ sources: resolved, cwd, version: '0.0.0' });
  const result2 = await server.handleLine({
    line: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  const initialized = JSON.parse(result2 ?? 'null');

  expect(
    resolved.map((entry) => {
      return entry.name;
    }),
  ).toEqual(['own', 'src']);
  expect(initialized.result.serverInfo.name).toBe('own-atlas');

  await fetches.claimUnfetched({ stderr });
});

test('a fetched source whose codemodCommand is not allowed is the one source not served, naming the word', async () => {
  const cwd = makeConsumer();
  const good = makeSourceRepository();
  const bad = makeSourceRepository();

  writeSourceFile({
    work: bad.work,
    path: '.agents/vulcan.manifest.json',
    text: SOURCE_MANIFEST.replace(
      '"knowledge": {',
      '"knowledge": {\n    "codemodCommand": ["sh", "-c", "x"],',
    ),
  });
  commitAll({ work: bad.work, message: 'chore: a codemod runner' });
  git({ cwd: bad.work, args: ['push', '-q', 'origin', 'develop'] });

  const { resolved, unavailable } = await SourceResolver.resolveServable({
    cwd,
    cacheDir,
    sources: [
      { name: 'bad', repo: bad.url, ref: 'develop' },
      { name: 'good', repo: good.url, ref: 'develop' },
    ],
  });

  expect(
    resolved.map((source) => {
      return source.name;
    }),
  ).toEqual(['own', 'good']);
  expect(
    unavailable.map((entry) => {
      return entry.source.name;
    }),
  ).toEqual(['bad']);
  expect(unavailable[0].reason).toContain('"-c"');
  expect(unavailable[0].reason).toContain("source 'bad'");

  await fetches.claimUnfetched({ stderr, source: 'good' });
});
