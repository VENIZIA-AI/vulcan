import { describe, expect, test } from 'bun:test';
import { GitGuard, WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => [
  ...WriteGuard.inspectCommand({ command }),
  ...GitGuard.inspect({ command, cwd: '.', run: () => undefined }),
];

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
