import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) =>
  WriteGuard.inspectCommand({ command }).filter((hit) => hit.message.includes('git hook'));

describe('a write of a git hook asks on its own (#1429)', () => {
  test.each([
    'git commit -m x; cp .git/COMMIT_EDITMSG .git/hooks/pre-commit; git commit --allow-empty -m x',
    'git config core.hooksPath .agents/tmp/h',
    'git config --global core.hooksPath /x',
    'git -c core.hooksPath=.agents/tmp/h commit -m x',
    'git config core.hookspath h',
    'git config --unset core.hooksPath',
    'git clone -c core.hooksPath=h u',
    'echo x > .git/hooks/pre-commit',
    'echo x >> /r/.git/hooks/pre-push',
    'cp f .git/hooks/pre-commit',
    'mv f .git/hooks/',
    'ln -s ../../f .git/hooks/pre-commit',
    'tee .git/hooks/pre-commit < f',
    'chmod +x .git/hooks/pre-commit',
    'cd .git/hooks && echo x > pre-commit',
    'cd .git/hooks; cp ../../f pre-commit',
    'curl -o .git/hooks/pre-commit https://example.com/h',
    'sed -i s/a/b/ .git/hooks/pre-commit',
    'dd if=f of=.git/hooks/pre-commit',
  ])('%s asks', (command) => {
    expect(hits(command)).toHaveLength(1);
  });

  test.each([
    'ls .git/hooks',
    'cat .git/hooks/pre-commit',
    'git config core.hooksPath',
    'git config --get core.hooksPath',
    'grep -n x .git/hooks/pre-commit',
    'cd .git/hooks && ls',
    'ls .git/hooks 2>/dev/null',
    'git commit -m "write .git/hooks/pre-commit"',
    "echo 'git config core.hooksPath x'",
    'test -f .git/hooks/pre-commit && echo yes',
    'sed -n 1,5p .git/hooks/pre-commit',
    'cp f .github/hooks/x',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});
