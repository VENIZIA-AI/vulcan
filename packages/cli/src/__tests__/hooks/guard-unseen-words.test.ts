import { describe, expect, test } from 'bun:test';
import { GitGuard, WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => {
  return [
    ...WriteGuard.inspectCommand({ command }),
    ...GitGuard.inspect({
      command,
      cwd: '.',
      run: () => {
        return undefined;
      },
    }),
  ];
};

describe('a command that runs words the line does not show asks (#1438)', () => {
  test.each([
    'sh -c \'bun $0\' "$V"',
    'xargs bun <<< "$V"',
    'echo "$V" | xargs bun',
    'cat list | xargs node',
    'echo x | xargs -I{} bun {}',
    'echo x | xargs bun run',
    'parallel bun ::: a b',
    'xargs env -S \'bun\' <<< "$V"',
    'echo "$V" | xargs env -S',
    'echo x | xargs ssh host',
    'cat cmds | parallel ssh host {}',
    'find . -name x -exec {} \\;',
    'find . -exec bun {} \\;',
    'find . -exec node {} +',
    'find . -exec git {} \\;',
    "find . -exec sh -c '{}' \\;",
    "find . -name '*.sh' -exec bash {} \\;",
    'find . -execdir ssh host {} \\;',
    'git push $FLAGS origin main',
    'git push origin $B',
    'git push "$@"',
    'git push $(cat flags)',
    'git -C x push -u origin $B',
  ])('%s asks', (command) => {
    expect(hits(command).length).toBeGreaterThan(0);
  });

  test.each([
    'echo a | xargs bun test',
    'echo a | xargs -n1 bun x.ts',
    'ls | xargs wc -l',
    'ssh host uptime',
    "env -S 'bun x.ts'",
    "find . -name '*.ts' -exec wc -l {} +",
    'find . -exec grep -n x {} \\;',
    "find . -name '*.sh' -exec bash -n {} \\;",
    'find . -exec bun test {} \\;',
    'find . -exec git add {} \\;',
    'git push',
    'git push -u origin fix/x',
    'git push origin main 2>$LOG',
    'bun run test:unit',
    'grep "an http server" src; bun run test:unit',
    'grep "an http server" src; bun run build:cli',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

describe('an option, a wrapper or an alias that hides what runs asks (#1438 review)', () => {
  test.each([
    'echo x.ts | xargs bun --cwd .',
    'xargs bun -r ./p.ts < f',
    'xargs bun --preload ./p.ts < f',
    'xargs bun --env-file .env < f',
    'xargs node -r ./p.js < f',
    'xargs node --require ./p.js < f',
    'xargs node --import ./p.mjs < f',
    'xargs bash -O extglob < f',
    'xargs bash --rcfile r < f',
    'xargs sh -o posix < f',
    'xargs git --git-dir .git < f',
    'xargs git --work-tree . < f',
    'find . -exec bun --cwd . {} \\;',
    'find . -exec node -r ./p {} \\;',
    "echo 'git push -f origin main' | xargs env --split-string",
    "echo 'git push -f origin main' | xargs env --sp",
    "echo 'git push -f origin main' | xargs env",
    'xargs nice < f',
    'xargs timeout 5 < f',
    'git push {-f,} origin main',
    'git push --{force,} origin main',
    'git push origin {+main,}',
    'git {push,-f} origin main',
    'git -c alias.p=push p -f origin main',
    "git -c 'alias.x=!sh x' x",
    'bun exec "git push -f origin main"',
    'bun --silent exec "git push -f origin main"',
    'for b in main develop; do git push -f origin $b; done',
    'for b in $(cat list); do git push origin --delete $b; done',
  ])('%s asks', (command) => {
    expect(hits(command).length).toBeGreaterThan(0);
  });

  test.each([
    'for b in feat/a feat/b; do git push origin --delete $b; done',
    'for b in feat/a feat/b; do git push -u origin "${b}"; done',
    "echo x | xargs -I{} sh -c 'echo {}'",
    'ls | xargs bash -n',
    'cat list | xargs bash -euo pipefail check.sh',
    'cat list | xargs bun test --bail',
    'cat list | xargs bun --silent run build',
    'cat list | xargs -I{} git -C {} status',
    'cat list | xargs git --no-pager log',
    'ls | xargs grep env',
    "find . -name '*.ts' -exec bun --bail test {} +",
    'git log @{u}..HEAD',
    'git push origin HEAD@{0}:feat/a',
    'git -c core.quotepath=off status',
    'bun exec "ls -la"',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

test('a loop that needs more git queries than a line may make asks, and is not denied', () => {
  const command = 'for b in a b c d e f g h i j; do git branch -d $b; done';
  const found = GitGuard.inspect({
    command,
    cwd: '.',
    run: () => {
      return undefined;
    },
  });

  expect(
    found.map((hit) => {
      return hit.decision;
    }),
  ).toContain('ask');
  expect(
    found.filter((hit) => {
      return hit.message.includes('more git or gh queries');
    }),
  ).toEqual([expect.objectContaining({ decision: 'ask' })]);
});
