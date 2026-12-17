import { describe, expect, test } from 'bun:test';
import { WriteGuard } from '../../hooks/index.ts';

const hits = (command: string) => {
  return WriteGuard.inspectCommand({ command });
};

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
    'BASH_ENV= bash -c x',
    'BASH_ENV=/dev/null bash -c x',
    'echo $BASH_ENV',
    'echo "${BASH_ALIASES[ls]}"',
    'unset BASH_ENV; bash -c x',
    'bash -c x -l',
    'bash x.sh -i',
    'bash -euo pipefail x.sh',
    'bash -n x.sh',
    'ssh -i key host ls',
    'bash -i -c x',
    'bash -lc true',
    'zsh -o interactive -c true',
    'grep BASH_ENV= scripts/x.sh',
  ])('%s stays quiet', (command) => {
    expect(hits(command)).toEqual([]);
  });
});

test.each([
  'HOME=. bash -c x',
  'HOME=. zsh -c true',
  'HOME=. bash -l -c true',
  'HOME=. sh --login -c true',
  'HOME=. zsh -o interactive -c true',
  'export HOME=.; sh -c true',
  'ENV=a.sh sh -c x',
  'bash --rcfile a.sh -i -c true',
  'bash --init-file a.sh -i -c x',
  'bash --rcfile=a.sh -c x',
])('%s asks: the shell may load a startup file', (command) => {
  expect(hits(command).length).toBeGreaterThan(0);
});
