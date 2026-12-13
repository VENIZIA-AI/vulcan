import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ParityScratch } from '../scratch.ts';

const FAKE = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '.agents',
  'tmp',
  'parity',
  'test-broken-repo',
);

afterAll(() => {
  rmSync(FAKE, { recursive: true, force: true });
});

describe('the scratch project', () => {
  test('a sync that fails stops the setup with its output and what to run', () => {
    const entry = join(FAKE, 'packages', 'cli', 'src', 'entry');

    mkdirSync(entry, { recursive: true });
    writeFileSync(
      join(entry, 'cli.ts'),
      "process.stderr.write('Cannot find module atlas\\n');\nprocess.exit(1);\n",
    );

    expect(() => ParityScratch.create({ repo: FAKE, date: 'broken' })).toThrow(
      /vulcan project sync .*exit 1[\s\S]*Cannot find module atlas[\s\S]*bun install && make okf atlas/,
    );
  });
});
