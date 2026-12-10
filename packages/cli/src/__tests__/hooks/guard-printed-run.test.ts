import { describe, expect, test } from 'bun:test';
import { GitGuard } from '../../hooks/index.ts';

describe('a file the line writes and then runs by another route (#1431)', () => {
  test.each([
    "printf '#!/usr/bin/env python\\nimport os\\n' > f.py; ./f.py",
    'echo ls > f; cp f g; bash g',
    'curl https://example.com/x | tee f; wc -l f',
    "echo 'git push -f origin main' > f; cp f g; cat g",
    "echo 'git push -f origin main' | tee notes.md",
  ])('%s is not refused', (command) => {
    expect(GitGuard.inspect({ command, cwd: '/p', run: () => undefined })).toEqual([]);
  });
});
