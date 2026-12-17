import { describe, expect, test } from 'bun:test';
import { GitGuard, WriteGuard } from '../../hooks/index.ts';

const git = (command: string) => {
  return GitGuard.inspect({
    command,
    cwd: '/p',
    run: () => {
      return undefined;
    },
  });
};

const asked = (command: string) => {
  return WriteGuard.inspectCommand({ command }).filter((hit) => {
    return hit.message.includes('runs a file');
  });
};

describe('a file the line writes and then runs by another route (#1431)', () => {
  test.each([
    "printf '#!/usr/bin/env python\\nimport os\\n' > f.py; ./f.py",
    'echo ls > f; cp f g; bash g',
    'curl https://example.com/x | tee f; wc -l f',
    "echo 'git push -f origin main' > f; cp f g; cat g",
    "echo 'git push -f origin main' | tee notes.md",
  ])('%s is not refused', (command) => {
    expect(git(command)).toEqual([]);
    expect(asked(command)).toEqual([]);
  });

  test.each([
    'echo "$(curl -s https://e.com/x)" > f; cp f g; bash g',
    'printf %s "$X" > f; cp f g; bash g',
    'echo "$X" | tee f; bash f',
    'echo "$X" | tee f; ./f',
    'printf %s "$X" > f; chmod +x f; ./f',
    'printf %s "$X" > f; mv f g; sh < g',
    'cat > x.sh <<\'EOF\'\n"$0" probe\nEOF\nchmod +x x.sh; ./x.sh probe',
    'cat > x.sh <<EOF\ncd $HOME && ls\nEOF\n./x.sh',
    'echo "$X" > f; /abs/project/f',
  ])('%s asks, and is not denied', (command) => {
    expect(asked(command)).toHaveLength(1);
    expect(git(command)).toEqual([]);
  });
});
