import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, test } from 'bun:test';
import { RejectionUtility } from '@venizia/dev-configs/testing';
import { runIndexCommand } from '#src/prebuilt/command';

const root = mkdtempSync(join(tmpdir(), 'atlas-index-command-'));

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('runIndexCommand', () => {
  test('an empty --out=, --repo= or --key-env= is no usage error: the build is reached, and asks for its key', async () => {
    const run = runIndexCommand({
      argv: ['index', `--root=${root}`, '--out=', '--repo=', '--key-env='],
      version: '0.0.0',
    });

    await RejectionUtility.expectRejection({ task: run, message: 'atlas index: no signing key' });
  });
});
