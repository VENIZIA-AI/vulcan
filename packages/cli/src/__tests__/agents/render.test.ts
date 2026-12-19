import { describe, expect, test } from 'bun:test';
import { McpConfig } from '../../agents/index.ts';

const CODEX_BLOCK_START = '# vulcan:atlas:start';

const CODEX_BLOCK_END = '# vulcan:atlas:end';

const ROOT = '/work/demo';

const ENTRY = {
  command: 'bun',
  args: [`${ROOT}/node_modules/.bin/vulcan`, 'atlas', 'mcp', '--root', ROOT],
};

describe('McpConfig.atlasServerEntry', () => {
  test("calls the project's own vulcan by absolute path, so the starting directory does not matter", () => {
    expect(McpConfig.atlasServerEntry({ root: ROOT })).toEqual(ENTRY);
  });
});

describe('McpConfig.mergeServers (mcpServers)', () => {
  const merge = (opts: { text: string | undefined }) => {
    return McpConfig.mergeServers({ text: opts.text, key: 'mcpServers', entry: ENTRY });
  };

  test('no file yet: a new one holding only the atlas entry', () => {
    const result = merge({ text: undefined });

    expect(result).toEqual({
      ok: true,
      changed: true,
      text: `${JSON.stringify({ mcpServers: { atlas: ENTRY } }, null, 2)}\n`,
    });
  });

  test('other servers and other keys stay, in order, and atlas is added last', () => {
    const before = JSON.stringify({
      theme: 'dark',
      mcpServers: { zed: { command: 'z' } },
      tail: 1,
    });
    const result = merge({ text: before });

    expect(result.ok && JSON.parse(result.text)).toEqual({
      theme: 'dark',
      mcpServers: { zed: { command: 'z' }, atlas: ENTRY },
      tail: 1,
    });
    expect(result.ok && Object.keys(JSON.parse(result.text))).toEqual([
      'theme',
      'mcpServers',
      'tail',
    ]);
    expect(result.ok && Object.keys(JSON.parse(result.text).mcpServers)).toEqual(['zed', 'atlas']);
  });

  test("an atlas entry that is already there is the user's: left as it is, nothing changes", () => {
    const before = `${JSON.stringify({ mcpServers: { atlas: { command: 'mine' } } }, null, 2)}\n`;

    expect(merge({ text: before })).toEqual({ ok: true, changed: false, text: before });
  });

  test('an atlas entry this sync wrote for another place is rewritten for this one', () => {
    const moved = McpConfig.atlasServerEntry({ root: '/old/place/demo' });
    const before = `${JSON.stringify({ keep: 1, mcpServers: { zed: { command: 'z' }, atlas: moved } }, null, 2)}\n`;
    const result = merge({ text: before });

    expect(result.ok && result.changed).toBe(true);
    expect(result.ok && JSON.parse(result.text)).toEqual({
      keep: 1,
      mcpServers: { zed: { command: 'z' }, atlas: ENTRY },
    });
    expect(result.ok && Object.keys(JSON.parse(result.text).mcpServers)).toEqual(['zed', 'atlas']);
  });

  test('the same entry again is unchanged', () => {
    const before = `${JSON.stringify({ mcpServers: { atlas: ENTRY } }, null, 2)}\n`;

    expect(merge({ text: before })).toEqual({ ok: true, changed: false, text: before });
  });

  test("an entry that only looks like ours but has another shape is the user's", () => {
    for (const mine of [
      {
        command: 'bun',
        args: ['x', '--no-install', 'vulcan', 'x', 'atlas', 'mcp', '--root', '.', '--source', 'x'], // retired-form: the entry an earlier release wrote, which a sync still recognises
      },
      { command: 'bun', args: ['x', 'vulcan', 'x', 'atlas', 'mcp', '--root', '.'] }, // retired-form: the entry an earlier release wrote, which a sync still recognises
      {
        command: 'node',
        args: ['/old/node_modules/.bin/vulcan', 'x', 'atlas', 'mcp', '--root', '/old'], // retired-form: an entry of the release before the scopes
      },
      {
        command: 'bun',
        args: [
          '/old/node_modules/.bin/vulcan',
          'x',
          'atlas',
          'mcp',
          '--root',
          '/old',
          '--source',
          'x',
        ],
      },
      {
        command: 'bun',
        args: ['/old/node_modules/.bin/vulcan', 'x', 'atlas', 'mcp', '--root', '/elsewhere'], // retired-form: an entry of the release before the scopes
      },
    ]) {
      const before = `${JSON.stringify({ mcpServers: { atlas: mine } }, null, 2)}\n`;

      expect(merge({ text: before })).toEqual({ ok: true, changed: false, text: before });
    }
  });

  test('the relative entry of the root .mcp.json is ours: left as it is, never rewritten', () => {
    const before = `${JSON.stringify({ mcpServers: { atlas: McpConfig.canonicalAtlasEntry() } }, null, 2)}\n`;

    expect(
      McpConfig.mergeServers({
        text: before,
        key: 'mcpServers',
        entry: McpConfig.canonicalAtlasEntry(),
      }),
    ).toEqual({ ok: true, changed: false, text: before });
    expect(McpConfig.removeEntry({ text: before, key: 'mcpServers' })).toEqual({
      ok: true,
      outcome: 'removed',
      text: undefined,
    });
  });

  test('a file without the server map gets one', () => {
    const result = merge({ text: '{ "other": true }' });

    expect(result.ok && JSON.parse(result.text)).toEqual({
      other: true,
      mcpServers: { atlas: ENTRY },
    });
  });

  test('invalid JSON, or JSON that is not an object, is not touched', () => {
    expect(merge({ text: '{ nope' })).toEqual({ ok: false, reason: 'not valid JSON' });
    expect(merge({ text: '[1]' })).toEqual({ ok: false, reason: 'not a JSON object' });
    expect(merge({ text: '{ "mcpServers": [] }' })).toEqual({
      ok: false,
      reason: 'mcpServers is not an object',
    });
  });
});

describe('McpConfig.mergeServers (servers, for VS Code)', () => {
  test('uses the servers key and a stdio type', () => {
    const result = McpConfig.mergeServers({
      text: undefined,
      key: 'servers',
      entry: { type: 'stdio', ...ENTRY },
    });

    expect(result.ok && JSON.parse(result.text)).toEqual({
      servers: { atlas: { type: 'stdio', ...ENTRY } },
    });
  });

  test('a VS Code entry written for another place is rewritten, keeping its type', () => {
    const entry = { type: 'stdio', ...ENTRY };
    const old = { type: 'stdio', ...McpConfig.atlasServerEntry({ root: '/old/demo' }) };
    const result = McpConfig.mergeServers({
      text: JSON.stringify({ servers: { atlas: old } }),
      key: 'servers',
      entry,
    });

    expect(result.ok && result.changed).toBe(true);
    expect(result.ok && JSON.parse(result.text).servers.atlas).toEqual(entry);
  });

  test('keeps the inputs list VS Code files carry', () => {
    const before = JSON.stringify({ inputs: [{ id: 'k' }], servers: {} });
    const result = McpConfig.mergeServers({
      text: before,
      key: 'servers',
      entry: { type: 'stdio', ...ENTRY },
    });

    expect(result.ok && JSON.parse(result.text).inputs).toEqual([{ id: 'k' }]);
  });
});

describe('McpConfig.mergeCodexToml', () => {
  const block = (): string => {
    return [
      CODEX_BLOCK_START,
      '[mcp_servers.atlas]',
      'command = "bun"',
      `args = ["${ROOT}/node_modules/.bin/vulcan", "atlas", "mcp", "--root", "${ROOT}"]`,
      CODEX_BLOCK_END,
      '',
    ].join('\n');
  };

  test('no file yet: only the block', () => {
    expect(McpConfig.mergeCodexToml({ text: undefined, root: ROOT })).toEqual({
      ok: true,
      changed: true,
      text: block(),
    });
  });

  test('other settings stay and the block is appended after a blank line', () => {
    const before = 'model = "gpt"\n\n[mcp_servers.other]\ncommand = "x"\n';
    const result = McpConfig.mergeCodexToml({ text: before, root: ROOT });

    expect(result).toEqual({ ok: true, changed: true, text: `${before}\n${block()}` });
  });

  test('the same block again changes nothing', () => {
    expect(McpConfig.mergeCodexToml({ text: block(), root: ROOT })).toEqual({
      ok: true,
      changed: false,
      text: block(),
    });
  });

  test('a block written for another root is replaced between its markers, the rest untouched', () => {
    const old = block().replaceAll(ROOT, '/old/place');
    const before = `model = "gpt"\n\n${old}\n[tail]\nx = 1\n`;
    const result = McpConfig.mergeCodexToml({ text: before, root: ROOT });

    expect(result).toEqual({
      ok: true,
      changed: true,
      text: `model = "gpt"\n\n${block()}\n[tail]\nx = 1\n`,
    });
  });

  test('an atlas table the user wrote outside the markers is left alone and reported', () => {
    const before = '[mcp_servers.atlas]\ncommand = "mine"\n';

    expect(McpConfig.mergeCodexToml({ text: before, root: ROOT })).toEqual({
      ok: false,
      reason: 'a [mcp_servers.atlas] table is already there outside the vulcan markers',
    });
  });
});

describe('McpConfig.removeEntry', () => {
  const remove = (opts: { document: unknown; key?: string }) => {
    return McpConfig.removeEntry({
      text: JSON.stringify(opts.document),
      key: opts.key ?? 'mcpServers',
    });
  };

  test('a file that held only the atlas entry is deleted', () => {
    expect(remove({ document: { mcpServers: { atlas: ENTRY } } })).toEqual({
      ok: true,
      outcome: 'removed',
      text: undefined,
    });
  });

  test('other servers and keys stay', () => {
    const result = remove({
      document: { other: 1, mcpServers: { mine: { command: 'x' }, atlas: ENTRY } },
    });

    expect(result.ok && result.outcome === 'removed' && JSON.parse(result.text ?? '')).toEqual({
      other: 1,
      mcpServers: { mine: { command: 'x' } },
    });
  });

  test('a VS Code file keeps nothing but an empty inputs list: it is deleted', () => {
    expect(
      remove({
        document: { inputs: [], servers: { atlas: { type: 'stdio', ...ENTRY } } },
        key: 'servers',
      }),
    ).toEqual({ ok: true, outcome: 'removed', text: undefined });
  });

  test("an entry of another shape is the user's, an absent one is absent, a broken file is reported", () => {
    expect(remove({ document: { mcpServers: { atlas: { command: 'mine' } } } })).toEqual({
      ok: false,
      reason: 'the atlas entry is not the one sync wrote - left alone',
    });
    expect(remove({ document: { mcpServers: {} } })).toEqual({ ok: true, outcome: 'absent' });
    expect(McpConfig.removeEntry({ text: '{ nope', key: 'mcpServers' })).toEqual({
      ok: false,
      reason: 'not valid JSON - left untouched',
    });
  });
});

describe('McpConfig.removeCodexBlock', () => {
  const block = [
    CODEX_BLOCK_START,
    '[mcp_servers.atlas]',
    'command = "bun"',
    CODEX_BLOCK_END,
    '',
  ].join('\n');

  test('only the block: nothing is left', () => {
    expect(McpConfig.removeCodexBlock({ text: block })).toEqual({ changed: true, text: undefined });
  });

  test('the rest of the file stays', () => {
    expect(McpConfig.removeCodexBlock({ text: `model = "gpt"\n\n${block}` })).toEqual({
      changed: true,
      text: 'model = "gpt"\n',
    });
    expect(
      McpConfig.removeCodexBlock({ text: `model = "gpt"\n\n${block}\n[tail]\nx = 1\n` }),
    ).toEqual({
      changed: true,
      text: 'model = "gpt"\n\n[tail]\nx = 1\n',
    });
  });

  test('no block: unchanged', () => {
    expect(McpConfig.removeCodexBlock({ text: 'model = "gpt"\n' })).toEqual({
      changed: false,
      text: 'model = "gpt"\n',
    });
  });
});
