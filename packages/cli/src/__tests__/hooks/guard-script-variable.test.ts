import { describe, expect, test } from 'bun:test';
import { OutsideGuard, WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) =>
  WriteGuard.inspectCommand({ command }).filter((hit) => hit.message.startsWith('bun or node get'));

describe('a word bun or node get from an expansion outside quotes asks (#1422)', () => {
  test.each([
    'V="node_modules/.bin/vulcan config format"; bun $V',
    'bun $V',
    'node $V',
    'if true; then V=x; fi; bun $V',
    '{ V=x; }; bun $V',
    'while read V; do bun $V; done',
    'bun --cwd . $V',
    'bun -r $V a.ts',
    'bun run $V',
    'bun $V$E',
    'bun a.ts $ARGS',
    'IFS=,; bun $V',
    'eval V=x; bun $V',
    ': ${V:=x}; bun $V',
    'set -- a b; bun $@',
    'bun "$@"',
    'bun "${a[@]}"',
    'f() { bun $1; }; f x',
    'bun $(which vulcan) config format',
    'bun `which vulcan`',
    'bun ${=a}',
    'export V=x; bun $V',
    'read V; bun $V',
    'for f in *.ts; do bun $f; done',
    'for f in $(ls); do bun $f; done',
    'for f in a.ts; do f=$X; bun $f; done',
    'for f in a.ts; do read f; bun $f; done',
    'for f in a.ts; do eval f=x; bun $f; done',
    'IFS=,; for f in a.ts,b; do bun $f; done',
    'bun $f; for f in a.ts; do :; done',
    'for f in a.ts; do :; done; bun $f',
    'timeout 3 bun $C',
  ])('%s asks', (command) => {
    expect(hits(command)).toHaveLength(1);
  });

  test.each([
    'bun a.ts',
    'bun "$V"',
    'node "${V}"',
    'f="$D/dir/guard.ts"; bun "$f"',
    'bun "$DIR/tool.ts" --out "$OUT"',
    "bun -e 'console.log(`$x`)'",
    'bun test src/a.test.ts',
    'echo $V',
    'for f in a.ts b.ts; do bun $f; done',
    'for f in a.ts b.ts; do bun --no-env-file --config=/dev/null $f; done',
    'for f in a.ts b.ts; do node ${f} --flag; done',
    'bun \\$V',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

describe('a variable of a loop over literal words is read with its values (#1422)', () => {
  test('the owner guard reads the command the loop runs', () => {
    const command = 'for f in "node_modules/.bin/vulcan config format"; do bun $f; done';
    const found = OutsideGuard.inspect({
      input: { tool: 'Bash', command, cwd: '/p', filePath: undefined },
      projectRoot: '/p',
      env: { HOME: '/nonexistent-home' },
    });

    expect(found.length).toBeGreaterThan(0);
  });
});
