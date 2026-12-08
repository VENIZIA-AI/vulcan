import { describe, expect, test } from 'bun:test';
import { GitGuard, ShellParser, WriteGuard } from '../../hooks/index.ts';

// A redirect may stand anywhere in a simple command, and the file of `<` is no word of it: bash runs
// `kubectl < /dev/null apply` as `kubectl apply`.

describe('the file of an input redirect is no word of the command', () => {
  const wordsOf = (command: string) => ShellParser.parseChecked({ command }).commands[0]?.words;

  test.each([
    ['vulcan config < /dev/null format', ['vulcan', 'config', 'format']],
    ['vulcan config 0< /dev/null format', ['vulcan', 'config', 'format']],
    ['kubectl </dev/null apply -f x', ['kubectl', 'apply', '-f', 'x']],
    ['cat < notes.txt', ['cat']],
    ['sort <> notes.txt', ['sort']],
  ])('%s', (command, words) => {
    expect(wordsOf(command)).toEqual(words);
  });

  test.each([
    'kubectl < /dev/null apply -f x',
    'docker < /dev/null compose up',
    'docker compose < /dev/null up',
    'psql < /dev/null -c "drop table x"',
  ])('%s asks', (command) => {
    expect(WriteGuard.inspectCommand({ command }).length).toBeGreaterThan(0);
  });

  test('git < /dev/null push --force is seen', () => {
    const hits = GitGuard.inspect({
      command: 'git < /dev/null push --force',
      cwd: '/p',
      run: () => undefined,
    });

    expect(hits.length).toBeGreaterThan(0);
  });
});
