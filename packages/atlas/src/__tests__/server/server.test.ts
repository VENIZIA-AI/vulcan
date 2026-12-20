import { RpcError } from '#src/protocol/common/index';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRepositoryServer } from '../helpers/server.helper.ts';

// A project read from its own committed
// manifest; changes and symbol over a project are server/repo-releases and server/repo-symbols.
const REPOSITORY_ROOT = join(__dirname, '..', 'fixtures', 'acme');

const TEST_VERSION = '0.0.0-test';

const tempDirectories: string[] = [];

const makeTempDirectory = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'atlas-server-test-'));

  tempDirectories.push(directory);

  return directory;
};

afterEach(() => {
  for (const directory of tempDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }

  tempDirectories.length = 0;
});

const parseReply = (
  line: string | null,
): {
  result?: {
    tools?: { name: string }[];
    content?: { text: string }[];
    serverInfo?: { version?: string };
  };
  error?: { message: string };
} => {
  return JSON.parse(line ?? 'null');
};

const listToolNames = async (opts: {
  transport: ReturnType<typeof buildRepositoryServer>;
}): Promise<string[]> => {
  const result2 = await opts.transport.handleLine({
    line: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  const reply = parseReply(result2);

  return (reply.result?.tools ?? []).map((tool) => {
    return tool.name;
  });
};

describe('SourcesServer.build for one repository source', () => {
  test('repo mode exposes exactly the search, get, symbol, version, changes and presets tools', async () => {
    const transport = buildRepositoryServer({
      root: REPOSITORY_ROOT,
      version: TEST_VERSION,
    });

    const result = await listToolNames({ transport });
    expect(result).toEqual(['search', 'get', 'symbol', 'version', 'changes', 'migrate', 'presets']);
  });

  test('serverInfo.version is whatever version buildServer was given, not a hardcoded string (I6)', async () => {
    const transport = buildRepositoryServer({
      root: REPOSITORY_ROOT,
      version: TEST_VERSION,
    });
    const result2 = await transport.handleLine({
      line: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    const reply = parseReply(result2);

    expect(reply.result?.serverInfo?.version).toBe(TEST_VERSION);
  });

  test('a root with no manifest throws a plain, RpcError-free error before any stdout write', () => {
    const root = makeTempDirectory();
    const writeSpy = spyOn(process.stdout, 'write').mockImplementation(() => {
      return true;
    });

    try {
      let caught: unknown;

      try {
        buildRepositoryServer({ root, version: TEST_VERSION });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(RpcError);

      expect(writeSpy).not.toHaveBeenCalled();
    } finally {
      writeSpy.mockRestore();
    }
  });
});
