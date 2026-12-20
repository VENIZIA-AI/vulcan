import type { IChunk } from '#src/corpus/index';
import { RpcErrorCodes } from '#src/protocol/common/index';
import { Transport } from '#src/protocol/index';
import { ReleaseStore } from '#src/releases/index';
import { ChunkStore } from '#src/search/store';
import { SourceChunks, SourceReleases, SourceSymbols } from '#src/sources/index';
import { SymbolStore } from '#src/symbols/index';
import { ChangesTool, SearchTool } from '#src/tools/index';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

const chunk = (opts: { id: string; document: string; body: string }): IChunk => {
  return {
    id: opts.id,
    corpus: 'wiki',
    document: opts.document,
    anchor: opts.id.split('#')[1] ?? '',
    headingPath: opts.document,
    title: opts.document,
    body: opts.body,
    symbols: '',
    metadata: '',
    authority: 1,
  };
};

const indexOf = (opts: { chunks: IChunk[] }): ChunkStore => {
  const store = new ChunkStore();

  store.add({ chunks: opts.chunks });

  return store;
};

const IGNIS = indexOf({
  chunks: [
    chunk({
      id: 'wiki:guide.md#boot',
      document: 'guide.md',
      body: 'The kernel boots the flywheel.',
    }),
    chunk({ id: 'wiki:shared.md#x', document: 'shared.md', body: 'Shared words about flywheels.' }),
  ],
});

const ARDOR = indexOf({
  chunks: [
    chunk({
      id: 'wiki:admin.md#panel',
      document: 'admin.md',
      body: 'The admin panel spins a flywheel.',
    }),
    chunk({ id: 'wiki:shared.md#x', document: 'shared.md', body: 'Other shared words.' }),
  ],
});

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('SourceChunks: sources of different size', () => {
  // bm25 weighs a word by how rare it is in its own index, so the same match scores far higher in a large one.
  const own = indexOf({
    chunks: [
      chunk({ id: 'wiki:list.md#top', document: 'list.md', body: 'A list with filters.' }),
      chunk({ id: 'wiki:next.md#top', document: 'next.md', body: 'Another list, plain.' }),
      ...Array.from({ length: 4 }, (_, at) => {
        return chunk({
          id: `wiki:own-${at}.md#top`,
          document: `own-${at}.md`,
          body: 'Unrelated words here.',
        });
      }),
    ],
  });
  const large = indexOf({
    chunks: [
      chunk({ id: 'wiki:query.md#top', document: 'query.md', body: 'Filters of a list query.' }),
      chunk({ id: 'wiki:page.md#top', document: 'page.md', body: 'A list of pages.' }),
      ...Array.from({ length: 200 }, (_, at) => {
        return chunk({
          id: `wiki:${at}.md#top`,
          document: `${at}.md`,
          body: 'Unrelated words here.',
        });
      }),
    ],
  });
  const chunks = new SourceChunks({
    sources: [
      {
        name: 'own',
        chunks: () => {
          return own;
        },
      },
      {
        name: 'large',
        chunks: () => {
          return large;
        },
      },
    ],
  });

  test('the hits take turns by their place in their own source, the first source first', () => {
    const { hits } = chunks.search({ query: 'list filters', limit: 4, offset: 0 });

    expect(
      hits.map((hit) => {
        return `${hit.source} ${hit.id}`;
      }),
    ).toEqual([
      'own wiki:list.md#top',
      'large wiki:query.md#top',
      'own wiki:next.md#top',
      'large wiki:page.md#top',
    ]);
    // The raw scores say otherwise: the large index's numbers are the bigger ones.
    expect(hits[1]?.score).toBeLessThan(hits[0]?.score ?? 0);
  });

  test('a page starts where the page before it ended', () => {
    const all = chunks.search({ query: 'list filters', limit: 4, offset: 0 }).hits;
    const second = chunks.search({ query: 'list filters', limit: 2, offset: 2 }).hits;

    expect(
      second.map((hit) => {
        return hit.id;
      }),
    ).toEqual(
      all.slice(2).map((hit) => {
        return hit.id;
      }),
    );
  });
});

describe('SourceChunks', () => {
  const chunks = new SourceChunks({
    sources: [
      {
        name: 'ignis',
        chunks: () => {
          return IGNIS;
        },
      },
      {
        name: 'ardor',
        chunks: () => {
          return ARDOR;
        },
      },
    ],
  });

  test('a search spans every source, and every hit names its source', () => {
    const { total, hits } = chunks.search({ query: 'flywheel', limit: 10, offset: 0 });

    expect(total).toBe(3);
    expect(
      hits
        .map((hit) => {
          return `${hit.source} ${hit.id}`;
        })
        .sort(),
    ).toEqual(['ardor wiki:admin.md#panel', 'ignis wiki:guide.md#boot', 'ignis wiki:shared.md#x']);
  });

  test('paging slices the merged hits, not each source on its own', () => {
    const first = chunks.search({ query: 'flywheel', limit: 2, offset: 0 }).hits;
    const rest = chunks.search({ query: 'flywheel', limit: 2, offset: 2 }).hits;

    expect(
      [...first, ...rest]
        .map((hit) => {
          return hit.id;
        })
        .sort(),
    ).toEqual(['wiki:admin.md#panel', 'wiki:guide.md#boot', 'wiki:shared.md#x']);
  });

  test('a search with a source answers from that source alone', () => {
    const { total, hits } = chunks.search({
      query: 'flywheel',
      source: 'ardor',
      limit: 10,
      offset: 0,
    });

    expect(total).toBe(1);
    expect(
      hits.map((hit) => {
        return `${hit.source} ${hit.id}`;
      }),
    ).toEqual(['ardor wiki:admin.md#panel']);
  });

  test('a search tool call with an unknown source is invalid params naming the known sources', async () => {
    const transport = new Transport({
      tools: [SearchTool.build({ store: chunks })],
      serverName: 'atlas-test',
      serverVersion: '0.0.0',
    });
    const result = await transport.handleLine({
      line: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search', arguments: { query: 'flywheel', source: 'other' } },
      }),
    });
    const reply = JSON.parse(result ?? 'null');

    expect(reply.error?.code).toBe(RpcErrorCodes.INVALID_PARAMS);
    expect(reply.error?.message).toBe("unknown source 'other'; known sources: ignis, ardor");

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: search |',
        "unknown source 'other'; known sources: ignis, ardor",
      ],
    });
  });

  test('the search tool schema offers the source filter', () => {
    const { inputSchema } = SearchTool.build({ store: chunks }).definition;

    expect(inputSchema.properties).toHaveProperty('source');
  });

  test('an id one source holds needs no source; an id two hold asks for it', () => {
    expect(chunks.get({ id: 'wiki:admin.md#panel' })?.source).toBe('ardor');
    expect(() => {
      return chunks.get({ id: 'wiki:shared.md#x' });
    }).toThrow("id 'wiki:shared.md#x' is in more than one source (ignis, ardor) - pass source");
    expect(chunks.get({ id: 'wiki:shared.md#x', source: 'ardor' })?.body).toBe(
      'Other shared words.',
    );
  });
});

const releasesOf = (opts: { dir: string; name: string; version: string }): ReleaseStore => {
  return new ReleaseStore({
    table: {
      livePackages: [opts.dir],
      packageMap: [{ dir: opts.dir, name: opts.name, aliases: [] }],
      releases: {
        [opts.dir]: [{ version: opts.version, date: '2026-01-02', sha: 'aaaaaaaa', order: 1 }],
      },
      changelogs: [
        {
          id: `changelog:2026-01-02-${opts.dir}`,
          file: 'x.md',
          date: '2026-01-02',
          title: 'x',
          packages: [opts.dir],
          badge: null,
          order: 1,
        },
      ],
    },
  });
};

describe('SourceReleases', () => {
  const releases = new SourceReleases({
    sources: [
      {
        name: 'ignis',
        releases: releasesOf({ dir: 'kernel', name: '@venizia/ignis-kernel', version: '0.2.0' }),
      },
      {
        name: 'ardor',
        releases: releasesOf({ dir: 'kernel', name: '@venizia/ardor-kernel', version: '0.1.0' }),
      },
    ],
  });

  test('a npm name routes to the source that releases it', () => {
    expect(releases.versionsOf({ package: '@venizia/ardor-kernel' })).toEqual(['0.1.0']);
    expect(releases.packageOf({ package: '@venizia/ignis-kernel' })).toBe('@venizia/ignis-kernel');
  });

  test('the lists of every source are one list: no repeats, sorted, the dates newest first, the reasons under each name', () => {
    const merged = new SourceReleases({
      sources: [
        {
          name: 'ignis',
          releases: releasesOf({ dir: 'kernel', name: '@venizia/ignis-kernel', version: '0.2.0' }),
        },
        {
          name: 'ardor',
          releases: releasesOf({ dir: 'boot', name: '@venizia/ardor-boot', version: '0.1.0' }),
        },
      ],
    });

    const names = ['@venizia/ardor-boot', '@venizia/ignis-kernel'];

    expect(merged.livePackages()).toEqual(names);
    expect(merged.declaredPackages()).toEqual(names);
    expect(merged.packages()).toEqual(names);
    expect(merged.entryDates()).toEqual(['2026-01-02']);
    expect(merged.emptyReason).toBe('ignis: no releases; ardor: no releases');
    expect(merged.noEntriesReason).toBe(
      'ignis: no dated changelog entries; ardor: no dated changelog entries',
    );
  });

  test('a directory two sources share is ambiguous, and the error names the npm names', () => {
    expect(() => {
      return releases.versionsOf({ package: 'kernel' });
    }).toThrow(
      "'kernel' names a package in more than one source - ask by npm name: @venizia/ignis-kernel (ignis), @venizia/ardor-kernel (ardor)",
    );
  });

  test('an ambiguous package reaches the client as invalid params, not an internal error', async () => {
    const transport = new Transport({
      tools: [ChangesTool.build({ releases })],
      serverName: 'atlas-test',
      serverVersion: '0.0.0',
    });
    const result = await transport.handleLine({
      line: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'changes', arguments: { package: 'kernel' } },
      }),
    });
    const reply = JSON.parse(result ?? 'null');

    expect(reply.error.code).toBe(RpcErrorCodes.INVALID_PARAMS);
    expect(reply.error.message).toContain(
      '@venizia/ignis-kernel (ignis), @venizia/ardor-kernel (ardor)',
    );

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "'kernel' names a package in more than one source",
      ],
    });
  });

  test('a date window spans every source, each entry naming its source', () => {
    const entries = releases.entriesBetween({ fromDate: '2026-01-01', toDate: '2026-01-03' });

    expect(
      entries
        .map((entry) => {
          return `${entry.source} ${entry.id}`;
        })
        .sort(),
    ).toEqual(['ardor changelog:2026-01-02-kernel', 'ignis changelog:2026-01-02-kernel']);
  });
});

describe('SourceSymbols', () => {
  test('records from every source, each naming its source', () => {
    const record = (opts: { pkg: string }) => {
      return {
        name: 'boot',
        package: opts.pkg,
        subpath: '.',
        specifier: opts.pkg,
        category: 'function',
        file: 'x.d.ts',
        line: 1,
        signature: 'boot(): void',
      };
    };

    const symbols = new SourceSymbols({
      sources: [
        {
          name: 'ignis',
          symbols: new SymbolStore({ symbols: [record({ pkg: '@venizia/ignis-kernel' })] }),
        },
        {
          name: 'ardor',
          symbols: new SymbolStore({ symbols: [record({ pkg: '@venizia/ardor-kernel' })] }),
        },
      ],
    });

    expect(
      symbols.lookup({ name: 'boot' }).map((found) => {
        return `${found.source} ${found.package}`;
      }),
    ).toEqual(['ignis @venizia/ignis-kernel', 'ardor @venizia/ardor-kernel']);
  });
});

describe('SourceReleases with a local project that has no release on this ref', () => {
  const local = new ReleaseStore({
    table: {
      livePackages: ['backends-core'],
      packageMap: [{ dir: 'backends-core', name: '@nx/core', aliases: ['apps/core'] }],
      releases: {},
      changelogs: [
        {
          id: 'changelog:2026-10-05-core',
          file: 'x.md',
          date: '2026-10-05',
          title: 'core',
          packages: ['backends-core'],
          badge: null,
        },
      ],
    },
  });
  const releases = new SourceReleases({
    sources: [
      {
        name: 'ignis',
        releases: releasesOf({ dir: 'kernel', name: '@venizia/ignis-kernel', version: '0.2.0' }),
      },
      { name: 'other', releases: local },
    ],
  });

  const ask = async (args: Record<string, unknown>) => {
    const transport = new Transport({
      tools: [ChangesTool.build({ releases })],
      serverName: 'atlas-test',
      serverVersion: '0.0.0',
    });
    const line = await transport.handleLine({
      line: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'changes', arguments: args },
      }),
    });

    return JSON.parse(line ?? 'null');
  };

  test('a declared package answers by npm name, directory key and alias - never "unknown package"', async () => {
    for (const name of ['@nx/core', 'backends-core', 'apps/core']) {
      const reply = await ask({ package: name });

      expect(reply.error, name).toBeUndefined();

      const payload = JSON.parse(reply.result.content[0].text);

      expect(payload.package).toBe('@nx/core');
      expect(payload.note).toContain('no release of @nx/core is recorded on this ref');
      expect(
        payload.entries.map((found: { id: string }) => {
          return found.id;
        }),
      ).toEqual(['changelog:2026-10-05-core']);
    }
  });

  test('a name no source declares is still unknown, naming the known packages', async () => {
    const reply = await ask({ package: '@nx/nope' });

    expect(reply.error.message).toContain("unknown package '@nx/nope'");

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "unknown package '@nx/nope'; known packages: @nx/core, @venizia/ignis-kernel",
      ],
    });
  });
});
