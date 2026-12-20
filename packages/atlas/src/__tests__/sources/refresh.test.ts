import { ProjectConfig } from '#src/common/project-config';
import { Refresher, SourceBoot, SourcesServer } from '#src/server/index';
import type { ISourceRecord } from '#src/server/status';
import { SourceResolver } from '#src/sources/index';
import type { IResolvedSource } from '#src/sources/index';
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { CapturedStderr } from '../helpers/stderr.helper.ts';
import {
  commitAll,
  git,
  makeSourceRepository,
  makeTempDirectory,
  NO_REGISTRY,
  TEMP_DIRECTORIES,
  writeSourceFile,
} from './source-repo.helper.ts';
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
  delete process.env.VULCAN_ATLAS_REFRESH_SECONDS;
});

const call = async (opts: {
  transport: ReturnType<typeof SourcesServer.build>;
  name: string;
  args?: Record<string, unknown>;
}) => {
  const result2 = await opts.transport.handleLine({
    line: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: opts.name, arguments: opts.args ?? {} },
    }),
  });
  const reply = JSON.parse(result2 ?? 'null');

  return JSON.parse(reply.result.content[0].text);
};

/** Calls `read` until it answers `expected`, for a refresh that runs in the background. */
const eventually = async (opts: { read: () => Promise<unknown>; expected: unknown }) => {
  let last: unknown;

  for (let attempt = 0; attempt < 80; attempt += 1) {
    const result = await opts.read();
    last = result;

    if (JSON.stringify(last) === JSON.stringify(opts.expected)) {
      return last;
    }

    await Bun.sleep(50);
  }

  return last;
};

const newestOf = async (opts: { transport: ReturnType<typeof SourcesServer.build> }) => {
  const answer = await call({ transport: opts.transport, name: 'version' });

  return answer.snapshot['@x/kernel'];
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

describe('a remote source keeps up with its ref while the server runs', () => {
  test('a release tag pushed after the start shows up after the interval, with no restart', async () => {
    const source = makeSourceRepository();
    const sources = await SourceResolver.resolve({
      cwd: makeTempDirectory({ prefix: 'atlas-consumer-' }),
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    const transport = SourcesServer.build({
      sources,
      cwd: sources[0].root,
      version: '0.0.0',
      refresh: { intervalMs: 20 },
    });

    const result = await newestOf({ transport });
    expect(result).toBe('1.0.0');

    writeSourceFile({ work: source.work, path: 'docs/notes.md', text: 'a release commit\n' });
    commitAll({ work: source.work, message: 'chore(kernel): release v1.1.0' });
    git({ cwd: source.work, args: ['tag', 'kernel-v1.1.0'] });
    git({ cwd: source.work, args: ['push', '-q', 'origin', 'develop', '--tags'] });
    await Bun.sleep(40);

    const result2 = await eventually({
      read: () => {
        return newestOf({ transport });
      },
      expected: '1.1.0',
    });
    expect(result2).toBe('1.1.0');

    await fetches.claimUnfetched({ stderr, some: true });
    await fetches.claimUnfetched({ stderr, release: '@x/kernel@1.1.0', some: true });
  });

  test('a new commit on the ref swaps the corpus: a search finds the new page', async () => {
    const source = makeSourceRepository();
    const sources = await SourceResolver.resolve({
      cwd: makeTempDirectory({ prefix: 'atlas-consumer-' }),
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    const transport = SourcesServer.build({
      sources,
      cwd: sources[0].root,
      version: '0.0.0',
      refresh: { intervalMs: 20 },
    });

    const total = async () => {
      const answer = await call({ transport, name: 'search', args: { query: 'bellows' } });

      return answer.total;
    };

    const result = await total();
    expect(result).toBe(0);

    writeSourceFile({
      work: source.work,
      path: '.agents/knowledge/overview/bellows.md',
      text: '---\ntype: Concept\ntitle: Bellows\ndescription: The bellows.\n---\n\nThe bellows feed the forge.\n',
    });
    commitAll({ work: source.work, message: 'docs: bellows' });
    git({ cwd: source.work, args: ['push', '-q', 'origin', 'develop'] });
    await Bun.sleep(40);

    const result2 = await eventually({ read: total, expected: 1 });
    expect(result2).toBe(1);

    await fetches.claimUnfetched({ stderr, some: true });
  });

  test('a swap is written to the record, so status names what is served now', async () => {
    const source = makeSourceRepository();
    const sources = await SourceResolver.resolve({
      cwd: makeTempDirectory({ prefix: 'atlas-consumer-' }),
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    const written = Promise.withResolvers<ISourceRecord>();
    const boot = new SourceBoot({
      sources: [],
      memory: {
        lastGood: () => {
          return undefined;
        },
        expectedMs: () => {
          return undefined;
        },
        prune: () => {},
        record: ({ entry }) => {
          return written.resolve(entry);
        },
      },
      indexer: async () => {
        return sources[0];
      },
    });
    let clock = 0;
    const transport = SourcesServer.build({
      sources,
      cwd: sources[0].root,
      version: '0.0.0',
      refresh: {
        intervalMs: 1000,
        now: () => {
          return clock;
        },
      },
      boot,
    });

    writeSourceFile({ work: source.work, path: 'docs/notes.md', text: 'a release commit\n' });
    commitAll({ work: source.work, message: 'chore(kernel): release v1.1.0' });
    git({ cwd: source.work, args: ['tag', 'kernel-v1.1.0'] });
    git({ cwd: source.work, args: ['push', '-q', 'origin', 'develop', '--tags'] });

    // Past the interval: this one call starts the refresh, and the record is what ends it.
    clock = 1000;
    await newestOf({ transport });

    const entry = await written.promise;

    expect(entry.state).toBe('ready');
    expect(entry.resolved?.sha).not.toBe(sources[0].sha);

    // Both sets were asked for their symbols: the one served at the start and the one swapped in.
    await fetches.claimUnfetched({ stderr, some: true });
    await fetches.claimUnfetched({ stderr, release: '@x/kernel@1.1.0', some: true });
  });

  test('inside the interval nothing is looked up again', async () => {
    const source = makeSourceRepository();
    const sources = await SourceResolver.resolve({
      cwd: makeTempDirectory({ prefix: 'atlas-consumer-' }),
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    let lookups = 0;
    const transport = SourcesServer.build({
      sources,
      cwd: sources[0].root,
      version: '0.0.0',
      refresh: {
        intervalMs: 60_000,
        resolve: async () => {
          lookups += 1;

          return sources[0];
        },
      },
    });

    await newestOf({ transport });
    await newestOf({ transport });
    await Bun.sleep(30);

    expect(lookups).toBe(0);

    await fetches.claimUnfetched({ stderr });
  });

  test('a source that cannot be reached keeps serving what it has', async () => {
    const source = makeSourceRepository();
    const sources = await SourceResolver.resolve({
      cwd: makeTempDirectory({ prefix: 'atlas-consumer-' }),
      cacheDir,
      sources: [{ name: 'src', repo: source.url, ref: 'develop' }],
    });
    const transport = SourcesServer.build({
      sources,
      cwd: sources[0].root,
      version: '0.0.0',
      refresh: {
        intervalMs: 10,
        resolve: async () => {
          throw new Error('the remote is down');
        },
      },
    });

    await newestOf({ transport });
    await Bun.sleep(40);

    const result = await newestOf({ transport });
    expect(result).toBe('1.0.0');

    await stderr.arrival({ parts: ['[Refresher] kept what it served'] });
    await fetches.claimUnfetched({ stderr });
    stderr.claimSome({ parts: ['[Refresher] kept what it served | error: the remote is down'] });
  });
});

describe('the project itself keeps up with its own tags', () => {
  test('a release tag created while the server runs shows after the interval', async () => {
    const source = makeSourceRepository();
    const project: IResolvedSource = {
      name: 'src',
      root: source.work,
      mode: 'repository',
      project: ProjectConfig.readAtlasProject({ root: source.work }),
    };
    const transport = SourcesServer.build({
      sources: [project],
      cwd: source.work,
      version: '0.0.0',
      refresh: { intervalMs: 20 },
    });

    const result = await newestOf({ transport });
    expect(result).toBe('1.0.0');

    writeSourceFile({ work: source.work, path: 'docs/notes.md', text: 'a release commit\n' });
    commitAll({ work: source.work, message: 'chore(kernel): release v1.2.0' });
    git({ cwd: source.work, args: ['tag', 'kernel-v1.2.0'] });
    await Bun.sleep(40);

    const result2 = await eventually({
      read: () => {
        return newestOf({ transport });
      },
      expected: '1.2.0',
    });
    expect(result2).toBe('1.2.0');
  });
});

describe('Refresher', () => {
  test('a poke inside the interval does nothing; after it, one refresh runs; a second poke while it runs is ignored', async () => {
    let now = 0;
    let runs = 0;

    let release: () => void = () => {};

    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const refresher = new Refresher({
      targets: [
        {
          refresh: async () => {
            runs += 1;
            await gate;
          },
        },
      ],
      intervalMs: 1000,
      now: () => {
        return now;
      },
    });

    refresher.poke();
    now = 999;
    refresher.poke();
    expect(runs).toBe(0);

    now = 1000;
    refresher.poke();
    refresher.poke();
    expect(runs).toBe(1);

    release();
    await Bun.sleep(0);
    now = 1500;
    refresher.poke();
    expect(runs).toBe(1);
    now = 2100;
    refresher.poke();
    await Bun.sleep(0);
    expect(runs).toBe(2);
  });

  test('a target that throws neither stops the others nor the caller', async () => {
    let ran = false;
    const refresher = new Refresher({
      targets: [
        {
          refresh: async () => {
            throw new Error('boom');
          },
        },
        {
          refresh: async () => {
            ran = true;
          },
        },
      ],
      intervalMs: 0,
      now: () => {
        return 10;
      },
    });

    refresher.poke();
    await Bun.sleep(0);

    expect(ran).toBe(true);

    stderr.claim({ parts: ['[Refresher] kept what it served | error: boom'] });
  });
});

describe('Refresher.configuredIntervalMs', () => {
  test('five minutes by default; VULCAN_ATLAS_REFRESH_SECONDS sets it; 0 turns it off', () => {
    expect(Refresher.configuredIntervalMs()).toBe(300_000);

    process.env.VULCAN_ATLAS_REFRESH_SECONDS = '30';
    expect(Refresher.configuredIntervalMs()).toBe(30_000);

    process.env.VULCAN_ATLAS_REFRESH_SECONDS = '0';
    expect(Refresher.configuredIntervalMs()).toBeUndefined();

    process.env.VULCAN_ATLAS_REFRESH_SECONDS = 'soon';
    expect(Refresher.configuredIntervalMs()).toBe(300_000);
  });
});
