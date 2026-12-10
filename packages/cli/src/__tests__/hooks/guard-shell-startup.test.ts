import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => WriteGuard.inspectCommand({ command });

describe('a file or an alias that a shell loads on its own asks (#1438)', () => {
  test.each([
    'BASH_ENV=a.sh bash -c x',
    'export BASH_ENV=a.sh; bash -c x',
    'env BASH_ENV=a.sh bash x.sh',
    'ENV=a.sh sh -i -c x',
    'HOME=. bash -i -c x',
    'HOME=. bash -ic x',
    'env HOME=/tmp/h zsh -i -c x',
    'ZDOTDIR=. zsh -i -c x',
    'export ZDOTDIR=$PWD; zsh -c x',
    'BASH_ALIASES[x]="git push -f"; x',
    "BASH_ALIASES[ls]='rm -rf .'",
    'aliases[x]="git push -f"; eval x',
  ])('%s asks', (command) => {
    expect(hits(command).length).toBeGreaterThan(0);
  });

  test.each([
    'ENV=production bun x.ts',
    'export ENV=test; bun test',
    'HOME=/tmp/h bun test',
    'HOME=. bash -c x',
    'BASH_ENV= bash -c x',
    'BASH_ENV=/dev/null bash -c x',
    'echo $BASH_ENV',
    'echo "${BASH_ALIASES[ls]}"',
    'unset BASH_ENV; bash -c x',
    'bash -i -c x',
    'grep BASH_ENV= scripts/x.sh',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});
