import { describe, expect, test } from 'bun:test';
import { OutsideGuard, WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => {
  return WriteGuard.inspectCommand({ command }).filter((hit) => {
    return hit.message.startsWith('bun or node get');
  });
};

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
    'bun x vulcan "$@"',
    'bun $SCRIPT --flag',
    'bun --preload $FILE x.ts',
    'bun run $NAME',
    'bun --bun $FILE x',
    'bun test $FILES',
    'node $FILE --check',
    'R="node_modules/.bin/vulcan config format "; bun $R/x.ts',
    "R='a b '; bun $R/x.ts",
    'R=a\\ b; bun $R/x.ts',
    'R=$(cat f); bun $R/x.ts',
    'bash <<EOF\nR="a b "\nbun $R/x.ts\nEOF',
    'R=`cat f`; bun $R/x.ts',
    'X="a b "; Y=$X; R=$Y; bun $R/x.ts',
    "R=$'a\\x20b'; bun $R/x.ts",
    'for v in "a b"; do R=$v; bun $R/x.ts; done',
    'D="$(pwd)/d"; bun $D/run.ts',
    'eval \'R="a b "\'; bun $R/x.ts',
    'read R; bun $R/x.ts',
    'mapfile R; bun $R/x.ts',
    'IFS=/; bun $R/x.ts',
    ': ${R:=a}; bun $R/x.ts',
    'printf -v R x; bun $R/x.ts',
    'declare R; bun $R/x.ts',
    'f() { :; }; bun $R/x.ts',
    'bun $(pwd)/x.ts',
    'set -- a; bun $1/x.ts',
    'for R in "a b "; do bun $R/x.ts; done',
    'bun --cwd $DIR run build',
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
    'bun ${R//_/ }/x.ts',
    'bun ${R/x/ }/x.ts',
    'bun ${R:+a b}/x.ts',
    'R=${X:-node_modules/.bin/vulcan config format .}; bun $R/x.ts',
    'echo "bun -e \'"; R="a b ."; echo "\'"; bun $R/x.ts',
    'echo "<<X"\nR="a b ."\necho "\nX"\nbun $R/x.ts',
    'R="a b "; cat <<E\nR="a b "\nE\nbun $R/x.ts',
    'source ./cfg.sh; bun $R/x.ts',
    '. ./cfg.sh; bun $R/x.ts',
    'false && V=a.ts; bun $V',
    'true || V=a.ts; bun $V',
    'if false; then :; V=a.ts; fi; bun $V',
    '(V=a.ts); bun $V',
    'V=a.ts | cat; bun $V',
    'V=a.ts; V=$X; bun $V',
    'V=a.ts; read V; bun $V',
    'bun $V; V=a.ts',
    'V=*.ts; bun $V',
    'V=a.ts bun $V',
    'V=a; for V in "node_modules/.bin/vulcan config format"; do :; done; bun $V',
    'cat > f.sh <<\'EOF\'\nR="node_modules/.bin/vulcan config format ."; bun $R/x.ts\nEOF\nbash f.sh',
  ])('%s asks', (command) => {
    expect(hits(command)).toHaveLength(1);
  });

  test.each([
    'bun a.ts',
    'f=src/a.test.ts; bun test $f',
    'V=/abs/bin/tool; bun $V runners check',
    'cd d; V=a.ts; bun $V',
    'V="a.ts"\nbun $V',
    'bun "${R// /}/x.ts"',
    'D=some/dir; bun $D/run.ts',
    'D=$PWD/dir; bun $D/run.ts',
    'D="/abs/dir"; bun $D/run.ts',
    "D='/abs/dir'; E=$D/e; bun $E/run.ts",
    'R=$X; bun $R/x.ts',
    'git log --format="a b"; bun $R/x.ts',
    'bun -e \'const label="a b"\'; bun $D/t.ts',
    'cat > t.ts <<EOF\nlabel="a b"\nEOF\nbun $D/t.ts',
    'bun $R/x.ts',
    'bun run $R/x.ts',
    'node hooks/$h.ts',
    'for h in a b; do bun hooks/$h.ts; done',
    'bun a.ts $ARGS',
    'bun tool.ts --dir $D',
    'bun "$R/x.ts" $n',
    'bun test src/a.test.ts $X',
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
  test('the owner guard reads the command a plain assignment makes', () => {
    const command = 'V=node_modules/.bin/vulcan; bun $V config format';
    const found = OutsideGuard.inspect({
      input: { tool: 'Bash', command, cwd: '/p', filePath: undefined },
      projectRoot: '/p',
      env: { HOME: '/nonexistent-home' },
    });

    expect(found.length).toBeGreaterThan(0);
  });
});
