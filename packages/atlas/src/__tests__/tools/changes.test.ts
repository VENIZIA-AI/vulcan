import { ignisProjectAt } from '../fixtures/ignis-packages.ts';
import { IGNIS_PACKAGE_MAP } from '../fixtures/ignis-packages.ts';
import { AtlasConstants } from '#src/common/index';
import { Chunker, CorpusLoader, RepositoryRoots } from '#src/corpus/index';
import { Transport } from '#src/protocol/index';
import { ReleaseStore } from '#src/releases/index';
import type { IReleaseTable } from '#src/releases/index';
import { ChunkStore } from '#src/search/store';
import { ChangesTool } from '#src/tools/changes.tool';
import { GetTool } from '#src/tools/get.tool';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test, afterEach, beforeEach } from 'bun:test';
import { ignisCommittedFileOf, IGNIS_ROOT } from '../helpers/ignis-root.helper.ts';
import { CapturedStderr } from '../helpers/stderr.helper.ts';

let stderr: CapturedStderr;

beforeEach(() => {
  stderr = CapturedStderr.start();
});

const REPOSITORY_ROOT = IGNIS_ROOT;

const entry = (opts: {
  date: string;
  slug: string;
  packages: string[];
  badge?: string | null;
  title?: string;
}) => {
  return {
    id: `changelog:${opts.date}-${opts.slug}`,
    file: `${opts.date}-${opts.slug}.md`,
    date: opts.date,
    title: opts.title ?? opts.slug,
    packages: opts.packages,
    badge: opts.badge ?? null,
  };
};

const TABLE: IReleaseTable = {
  livePackages: ['kernel', 'helpers'],
  packageMap: IGNIS_PACKAGE_MAP,
  releases: {
    kernel: [
      { version: '0.2.0-16', date: '2026-09-05', sha: 'fda2d717', order: 4 },
      { version: '0.2.0-15', date: '2026-09-05', sha: 'd1b3c139', order: 3 },
      { version: '0.2.0-14', date: '2026-09-04', sha: '5922b420', order: 2 },
      { version: '0.2.0-13', date: '2026-08-31', sha: '370fd0a2', order: 0 },
    ],
    helpers: [{ version: '0.2.0-12', date: '2026-09-04', sha: 'aaaaaaaa', order: 1 }],
  },
  changelogs: [
    entry({
      date: '2026-09-05',
      slug: 'list-response',
      packages: ['kernel'],
      badge: 'New Feature',
    }),
    entry({ date: '2026-09-04', slug: 'helpers-seams', packages: ['helpers'] }),
    entry({ date: '2026-09-02', slug: 'decorators', packages: ['boot', 'kernel'] }),
    entry({ date: '2026-08-31', slug: 'lower-edge', packages: ['kernel'] }),
  ],
};

const releases = new ReleaseStore({ table: TABLE });

interface IChangesPayload {
  package: string | null;
  from: string | null;
  to: string;
  entries: { id: string; date: string; title: string; badge: string | null; packages: string[] }[];
  truncated?: boolean;
  nextOffset?: number;
}

const callChanges = async (opts: {
  releases: ReleaseStore;
  args: Record<string, unknown>;
}): Promise<{
  error?: { code: number; message: string };
  result?: { content: { type: string; text: string }[] };
}> => {
  const transport = new Transport({
    tools: [ChangesTool.build({ releases: opts.releases })],
    serverName: 'atlas-test',
    serverVersion: '0.0.0',
  });
  const reply = await transport.handleLine({
    line: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'changes', arguments: opts.args },
    }),
  });

  return JSON.parse(reply ?? 'null');
};

const payloadOf = (reply: { result?: { content: { text: string }[] } }): IChangesPayload => {
  return JSON.parse(reply.result?.content[0]?.text ?? '{}');
};

/** Registered last: it fails on an unclaimed line, and a failing hook skips the hooks after it. */
afterEach(() => {
  stderr.restore();
});

describe('changes tool', () => {
  test('two versions of one package answer with the entries in that window', async () => {
    const result = await callChanges({
      releases,
      args: { package: 'kernel', from: '0.2.0-13', to: '0.2.0-16' },
    });
    const payload = payloadOf(result);

    expect(payload.package).toBe('@venizia/ignis-kernel');
    expect(payload.from).toBe('0.2.0-13');
    expect(payload.to).toBe('0.2.0-16');
    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).toEqual(['changelog:2026-09-05-list-response', 'changelog:2026-09-02-decorators']);
  });

  test('an entry dated exactly on the opening release is excluded', async () => {
    const result = await callChanges({
      releases,
      args: { package: 'kernel', from: '0.2.0-13', to: '0.2.0-16' },
    });
    const payload = payloadOf(result);

    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).not.toContain('changelog:2026-08-31-lower-edge');
  });

  test('a package with no versions given spans the newest day of releases, never an empty same-day window', async () => {
    const result = await callChanges({ releases, args: { package: 'kernel' } });
    const payload = payloadOf(result);

    // 0.2.0-15 shares 2026-09-05 with 0.2.0-16, so the lower bound is the newest EARLIER day.
    expect(payload.to).toBe('0.2.0-16');
    expect(payload.from).toBe('0.2.0-14');
    expect(
      payload.entries.map((record) => {
        return record.id;
      }),
    ).toEqual(['changelog:2026-09-05-list-response']);
  });

  test('the npm spelling of a package name is accepted', async () => {
    const result = await callChanges({ releases, args: { package: '@venizia/ignis-kernel' } });
    const payload = payloadOf(result);

    expect(payload.package).toBe('@venizia/ignis-kernel');
  });

  test('no package spans every package and reads from and to as dates', async () => {
    const result = await callChanges({ releases, args: { from: '2026-09-01', to: '2026-09-05' } });
    const payload = payloadOf(result);

    expect(payload.package).toBeNull();
    expect(payload.from).toBe('2026-09-01');
    expect(payload.to).toBe('2026-09-05');
    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).toEqual([
      'changelog:2026-09-05-list-response',
      'changelog:2026-09-04-helpers-seams',
      'changelog:2026-09-02-decorators',
    ]);
  });

  test('no package and no dates default to the newest day of changes', async () => {
    const result = await callChanges({ releases, args: {} });
    const payload = payloadOf(result);

    expect(payload.to).toBe('2026-09-05');
    expect(payload.from).toBe('2026-09-04');
    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).toEqual(['changelog:2026-09-05-list-response']);
  });

  test('every entry carries its date, title, badge and packages', async () => {
    const result = await callChanges({ releases, args: { package: 'kernel', from: '0.2.0-14' } });
    const payload = payloadOf(result);

    expect(payload.entries[0]).toEqual({
      id: 'changelog:2026-09-05-list-response',
      date: '2026-09-05',
      title: 'list-response',
      badge: 'New Feature',
      packages: ['@venizia/ignis-kernel'],
    });
  });

  test('two releases of one day leave an empty window - the window is dates, not commits', async () => {
    const result = await callChanges({
      releases,
      args: { package: 'kernel', from: '0.2.0-15', to: '0.2.0-16' },
    });
    const payload = payloadOf(result);

    expect(payload.entries).toEqual([]);
  });

  test('a declared package with no release answers its changelog entries and says there is no release', async () => {
    const result = await callChanges({ releases, args: { package: 'boot' } });
    const payload = payloadOf(result);

    expect(payload.package).toBe('@venizia/ignis-boot');
    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).toEqual(['changelog:2026-09-02-decorators']);
    expect((payload as { note?: string }).note).toContain(
      'no release of @venizia/ignis-boot is recorded on this ref',
    );
  });

  test('a declared package with no release and a version asked for says there is none, not that the version is unknown', async () => {
    const reply = await callChanges({ releases, args: { package: 'boot', from: '0.1.0' } });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toContain(
      'no release of @venizia/ignis-boot is recorded on this ref',
    );

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        'no release of @venizia/ignis-boot is recorded on this ref',
      ],
    });
  });

  test('an unknown package is -32602 naming the known ones, declared and unreleased included', async () => {
    const reply = await callChanges({ releases, args: { package: 'kernl' } });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toStartWith("unknown package 'kernl'; known packages: ");
    // @venizia/ignis-boot is declared and has no release: it is offered like a released one.
    expect(reply.error?.message).toContain('@venizia/ignis-boot');
    expect(reply.error?.message).toContain('@venizia/ignis-helpers');

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "unknown package 'kernl'; known packages: @venizia/dev-configs",
      ],
    });
  });

  test('an unknown version is -32602 naming the known ones', async () => {
    const reply = await callChanges({ releases, args: { package: 'kernel', to: '9.9.9' } });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toContain("unknown version '9.9.9' for @venizia/ignis-kernel");
    expect(reply.error?.message).toContain('0.2.0-16');

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "unknown version '9.9.9' for @venizia/ignis-kernel",
      ],
    });
  });

  test('the known-value list is capped at ten', async () => {
    const crowded = new ReleaseStore({
      table: {
        livePackages: [],
        packageMap: [],
        releases: {
          kernel: Array.from({ length: 25 }, (_unused, index) => {
            return {
              version: `0.2.0-${25 - index}`,
              date: '2026-09-05',
              sha: 'aaaaaaaa',
              order: index,
            };
          }),
        },
        changelogs: [],
      },
    });

    const reply = await callChanges({ releases: crowded, args: { package: 'kernel', to: 'nope' } });
    const listed = (reply.error?.message ?? '').split('known versions: ')[1] ?? '';

    expect(listed.split(', ')).toHaveLength(10);

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "unknown version 'nope' for kernel",
      ],
    });
  });

  test('a date is rejected where a version belongs, naming the versions that exist', async () => {
    const reply = await callChanges({
      releases,
      args: { package: 'kernel', from: '2026-08-31', to: '0.2.0-16' },
    });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toContain(
      "unknown version '2026-08-31' for @venizia/ignis-kernel",
    );

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "unknown version '2026-08-31' for @venizia/ignis-kernel",
      ],
    });
  });

  test('a version is rejected where a date belongs', async () => {
    const reply = await callChanges({ releases, args: { to: '0.2.0-16' } });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toBe(
      "to must be a YYYY-MM-DD date when no package is given; got '0.2.0-16'",
    );

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        "to must be a YYYY-MM-DD date when no package is given; got '0.2.0-16'",
      ],
    });
  });

  test('a long window is trimmed to the newest entries and says it was', async () => {
    const crowded = new ReleaseStore({
      table: {
        livePackages: [],
        packageMap: [],
        releases: TABLE.releases,
        changelogs: Array.from({ length: 30 }, (_unused, index) => {
          return entry({
            date: `2026-07-${String(index + 1).padStart(2, '0')}`,
            slug: `entry-number-${index}-with-a-long-enough-slug-to-cost-budget`,
            packages: ['kernel'],
            title: `A title long enough to make the reply outgrow its budget ${index}`,
          });
        }),
      },
    });

    const reply = await callChanges({
      releases: crowded,
      args: { from: '2026-01-01', to: '2026-09-05' },
    });
    const payload = payloadOf(reply);

    expect(reply.result?.content[0]?.text.length).toBeLessThanOrEqual(
      AtlasConstants.SEARCH_BUDGET_CHARS,
    );
    expect(payload.truncated).toBe(true);
    expect(payload.entries.length).toBeGreaterThan(0);
    expect(payload.entries[0].date).toBe('2026-07-30');
  });

  test('the pages of a long window, followed by nextOffset, hold every entry once, newest first', async () => {
    const crowded = new ReleaseStore({
      table: {
        livePackages: [],
        packageMap: [],
        releases: TABLE.releases,
        changelogs: Array.from({ length: 30 }, (_unused, index) => {
          return entry({
            date: `2026-07-${String(index + 1).padStart(2, '0')}`,
            slug: `entry-number-${index}-with-a-long-enough-slug-to-cost-budget`,
            packages: ['kernel'],
            title: `A title long enough to make the reply outgrow its budget ${index}`,
          });
        }),
      },
    });
    const seen: string[] = [];
    let offset: number | undefined;
    let pages = 0;

    do {
      const reply = await callChanges({
        releases: crowded,
        args: { from: '2026-01-01', to: '2026-09-05', ...(offset === undefined ? {} : { offset }) },
      });
      const payload = payloadOf(reply);

      expect(reply.result?.content[0]?.text.length).toBeLessThanOrEqual(
        AtlasConstants.SEARCH_BUDGET_CHARS,
      );
      expect(payload.truncated === true).toBe(payload.nextOffset !== undefined);
      seen.push(
        ...payload.entries.map((item) => {
          return item.date;
        }),
      );
      offset = payload.nextOffset;
      pages += 1;
    } while (offset !== undefined && pages < 40);

    expect(pages).toBeGreaterThan(1);
    expect(seen).toEqual(
      Array.from({ length: 30 }, (_unused, index) => {
        return `2026-07-${String(30 - index).padStart(2, '0')}`;
      }),
    );
  });

  test('an entry larger than the budget is still a page of its own, so paging always moves on', async () => {
    const huge = new ReleaseStore({
      table: {
        livePackages: [],
        packageMap: [],
        releases: TABLE.releases,
        changelogs: [
          entry({
            date: '2026-07-02',
            slug: 'huge',
            packages: ['kernel'],
            title: 'x'.repeat(3000),
          }),
          entry({ date: '2026-07-01', slug: 'small', packages: ['kernel'], title: 'small' }),
        ],
      },
    });
    const result = await callChanges({
      releases: huge,
      args: { from: '2026-01-01', to: '2026-09-05' },
    });
    const first = payloadOf(result);
    const result2 = await callChanges({
      releases: huge,
      args: { from: '2026-01-01', to: '2026-09-05', offset: first.nextOffset },
    });
    const second = payloadOf(result2);

    expect(
      first.entries.map((item) => {
        return item.date;
      }),
    ).toEqual(['2026-07-02']);
    expect(first.nextOffset).toBe(1);
    expect(
      second.entries.map((item) => {
        return item.date;
      }),
    ).toEqual(['2026-07-01']);
    expect(second.nextOffset).toBeUndefined();
  });

  test('an offset past the last entry answers an empty page with no nextOffset', async () => {
    const reply = await callChanges({
      releases,
      args: { package: 'kernel', from: '0.2.0-13', to: '0.2.0-16', offset: 50 },
    });
    const payload = payloadOf(reply);

    expect(payload.entries).toEqual([]);
    expect(payload.nextOffset).toBeUndefined();
    expect(payload.truncated).toBeUndefined();
  });

  test('a negative or fractional offset is refused', async () => {
    const negative = await callChanges({ releases, args: { offset: -1 } });
    const fractional = await callChanges({ releases, args: { offset: 1.5 } });

    expect(negative.error?.code).toBe(-32602);
    expect(fractional.error?.code).toBe(-32602);

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        'offset: Too small: expected number to be >=0',
      ],
    });
    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        'offset: expected int, received number',
      ],
    });
  });

  test('a source with no releases and no entries says why instead of guessing', async () => {
    const reply = await callChanges({
      releases: new ReleaseStore({
        table: { livePackages: [], packageMap: [], releases: {}, changelogs: [] },
        emptyReason: 'no releases: no tag matches <dir>-v<version>',
      }),
      args: {},
    });

    expect(reply.error?.code).toBe(-32602);
    expect(reply.error?.message).toBe('no releases: no tag matches <dir>-v<version>');

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        'no releases: no tag matches <dir>-v<version>',
      ],
    });
  });

  test('with dated entries and no release, dates still answer and versions say why they cannot', async () => {
    const dated = new ReleaseStore({
      table: {
        livePackages: [],
        packageMap: IGNIS_PACKAGE_MAP,
        releases: {},
        changelogs: [entry({ date: '2026-09-05', slug: 'list-response', packages: ['kernel'] })],
      },
      emptyReason: 'no release history: ignis was fetched without git',
    });
    const byDate = await callChanges({ releases: dated, args: { to: '2026-09-05' } });
    const byPackage = await callChanges({ releases: dated, args: { package: 'kernel' } });

    expect(
      payloadOf(byDate).entries.map((found) => {
        return found.id;
      }),
    ).toEqual(['changelog:2026-09-05-list-response']);
    expect(byPackage.error?.message).toBe('no release history: ignis was fetched without git');

    stderr.claim({
      parts: [
        '[Transport-callTool] Tool call failed | tool: changes |',
        'no release history: ignis was fetched without git',
      ],
    });
  });
});

// IGNIS's last committed release table - real data for the changes tool. IGNIS removed it when it
// adopted 0.2.0, so it is read from the commit before; this gate is about the tool, not the table.
const IGNIS_RELEASES = ignisCommittedFileOf({ path: '.agents/knowledge/reference/releases.json' });

const hasRepositoryRoots =
  existsSync(join(REPOSITORY_ROOT, 'docs/wiki/content')) &&
  existsSync(join(REPOSITORY_ROOT, '.agents/knowledge')) &&
  IGNIS_RELEASES !== undefined;

describe.skipIf(!hasRepositoryRoots)('the P3 acceptance gate, over the real release table', () => {
  const realReleases = new ReleaseStore({
    table: {
      livePackages: [],
      packageMap: [],
      ...(IGNIS_RELEASES === undefined
        ? { releases: {}, changelogs: [] }
        : JSON.parse(IGNIS_RELEASES)),
    },
  });
  const documents = CorpusLoader.getInstance().load({
    roots: RepositoryRoots.resolve({ project: ignisProjectAt({ root: REPOSITORY_ROOT }) }),
  });
  const chunker = Chunker.getInstance();
  const store = new ChunkStore();

  store.add({
    chunks: documents.flatMap((document) => {
      return chunker.chunk({ document });
    }),
  });

  const getTransport = new Transport({
    tools: [GetTool.build({ store })],
    serverName: 'atlas-test',
    serverVersion: '0.0.0',
  });

  test('kernel 0.2.0-13 to 0.2.0-16 lists exactly the entries dated inside that window', async () => {
    const result = await callChanges({
      releases: realReleases,
      args: { package: 'kernel', from: '0.2.0-13', to: '0.2.0-16' },
    });
    const payload = payloadOf(result);

    const fromDate = realReleases.releaseDateOf({ package: 'kernel', version: '0.2.0-13' }) ?? '';
    const toDate = realReleases.releaseDateOf({ package: 'kernel', version: '0.2.0-16' }) ?? '';
    const expected = realReleases
      .entriesBetween({ package: 'kernel', fromDate, toDate })
      .map((item) => {
        return item.id;
      });

    expect(payload.truncated).toBeUndefined();
    expect(
      payload.entries.map((item) => {
        return item.id;
      }),
    ).toEqual(expected);

    for (const item of payload.entries) {
      expect(item.date > fromDate && item.date <= toDate).toBe(true);
      expect(item.packages).toContain('kernel');
    }
  });

  test('every id it returned resolves through the get tool', async () => {
    const result = await callChanges({
      releases: realReleases,
      args: { package: 'kernel', from: '0.2.0-13', to: '0.2.0-16' },
    });
    const payload = payloadOf(result);

    expect(payload.entries.length).toBeGreaterThan(0);

    for (const item of payload.entries) {
      const reply = await getTransport.handleLine({
        line: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get', arguments: { id: item.id } },
        }),
      });
      const parsed: { error?: { message: string } } = JSON.parse(reply ?? 'null');

      expect(parsed.error, `${item.id}: ${parsed.error?.message}`).toBeUndefined();
    }
  });
});

describe('changes tool: version folder items carry their block', () => {
  const block = {
    id: 'thing-factory',
    symbols: ['Thing.make'],
    upgrade: { before: 'Thing.make()', after: 'ThingFactory.build()' },
    downgrade: { steps: ['Use Thing.make() again'] },
  };
  const folderTable: IReleaseTable = {
    ...TABLE,
    changelogs: [
      {
        ...entry({ date: '2026-09-05', slug: 'x', packages: ['kernel'] }),
        id: 'changelog:0.2.0#thing-factory',
        layout: 'folder',
        version: '0.2.0',
        section: 'Breaking',
        order: 4,
        migration: [block],
      },
      {
        ...entry({ date: '2026-09-05', slug: 'dated', packages: ['kernel'] }),
        order: 4,
        migration: [block],
      },
    ],
  };

  test('the folder item answers with its block; a dated entry keeps its shape', async () => {
    const reply = await callChanges({
      releases: new ReleaseStore({ table: folderTable }),
      args: { package: '@venizia/ignis-kernel', from: '0.2.0-14', to: '0.2.0-16' },
    });
    const entries: { id: string; migration?: unknown }[] = payloadOf(reply).entries;

    expect(
      entries.find((item) => {
        return item.id === 'changelog:0.2.0#thing-factory';
      })?.migration,
    ).toEqual([block]);
    expect(
      entries.find((item) => {
        return item.id === 'changelog:2026-09-05-dated';
      }),
    ).toBeDefined();
    expect(
      entries.find((item) => {
        return item.id === 'changelog:2026-09-05-dated';
      })?.migration,
    ).toBeUndefined();
  });
});
