import { describe, expect, test } from 'bun:test';
import { GitGuard } from '../../hooks/index.ts';

const decisions = (command: string): string[] =>
  GitGuard.inspect({ command, cwd: '/p', run: () => undefined }).map((hit) => hit.decision);

describe('a script file under an expanded folder is shown where the variable is quoted (#1422)', () => {
  test.each([
    'f="$D/dir/guard.ts"; bun "$f"',
    'f="${CLAUDE_PROJECT_DIR:-$PWD}/base/hooks/guard.ts"; bun "$f"',
    'f="$D/x.mjs"; node "${f}"',
  ])('%s stays quiet', (command) => {
    expect(decisions(command)).toEqual([]);
  });

  test.each([
    'f="$D/dir/guard.ts"; bun $f',
    'f="$D/dir/guard.ts"; bun "$f" $f',
    'f="$D/dir/guard"; bun "$f"',
    'f="$D/a.ts $X"; bun "$f"',
    'f="$(pwd)/a.ts"; bun "$f"',
    'f="${X:-$(ls)}/a.ts"; bun "$f"',
    'f="$D/a.ts"; f=$X; bun "$f"',
  ])('%s is refused', (command) => {
    expect(decisions(command)).toContain('deny');
  });
});
