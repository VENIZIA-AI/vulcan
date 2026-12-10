import { describe, expect, test } from 'bun:test';
import { GitGuard, WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => [
  ...WriteGuard.inspectCommand({ command }),
  ...GitGuard.inspect({ command, cwd: '.', run: () => undefined }),
];

describe('running what the line wrote by a longer way asks (#1438)', () => {
  test.each([
    "echo 'git push -f origin main' > f; install f g; bash g",
    "echo 'git push -f origin main' > f; install -m 755 f g; ./g",
    "echo 'git push -f origin main' > f; rsync f g; bash g",
    "echo 'git push -f origin main' > f; dd if=f of=g; bash g",
    "echo 'git push -f origin main' | dd of=f; bash f",
    "echo 'git push -f origin main' > a; cat a > b; bash b",
    "echo 'git push -f origin main' > f; cat f | tee g; bash g",
    "echo 'git push -f origin main' > f; sed '' f > g; bash g",
    "echo 'git push -f origin main' > x; tee f < x; bash f",
    "echo 'git push -f origin main' > f; cp f d/g; cd d; bash g",
    "echo 'git push -f origin main' > d/f; cd d; ./f",
    "echo 'git push -f origin main' > d/f; cd d; bash f",
    'echo \'#!/usr/bin/env node\' > f; echo \'require("child_process").execSync("git push -f origin main")\' >> f; chmod +x f; ./f',
    "echo 'git push -f origin main' > f.sh; bun f.sh",
    "echo 'git push -f origin main' > f.sh; bun run f.sh",
    "echo 'git push -f origin main' > a; cp a b d/; bash d/a",
    "echo 'git push -f origin main' > f; cp f d/; bash d/f",
    "echo 'git push -f origin main' > f; cp -t d f; bash d/f",
    "zsh -c 'source =(echo git push -f origin main)'",
    "source =(echo 'git push -f origin main')",
    "echo 'git push -f origin main' | fish",
    "fish -c 'git push -f origin main'",
    "fish <<< 'git push -f origin main'",
    "echo 'git push -f origin main' > f; fish f",
    "echo 'git push -f origin main' > f; mv -t d f; bash d/f",
    "echo 'git push -f origin main' > f; scp f g; sh g",
    "cat > a <<'EOF'\ngit push -f origin main\nEOF\ngrep . a > b\nbash b",
    "echo 'git push -f origin main' > f; head -n 1 f > g; . ./g",
  ])('%s asks', (command) => {
    expect(hits(command).length).toBeGreaterThan(0);
  });

  test.each([
    'echo ls > f; bash f',
    "cat > x.ts <<'EOF'\nconsole.log(1)\nEOF\nbun x.ts",
    'cp a b; bash c.sh',
    'cd d; bash g',
    'echo hi > log; cat log > all; wc -l all',
    'rsync -a src/ dst/; bash scripts/x.sh',
    'dd if=/dev/zero of=big bs=1M count=1',
    'echo ls > f; cd d; bash other.sh',
    'fish --version',
    'echo x > .env.example; cp .env.example d/; ls d',
    'echo 1 > n; cp n m; cat m',
    'bun x.sh.ts',
    'install -m 755 build/tool bin/tool; bin/tool --help',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});
