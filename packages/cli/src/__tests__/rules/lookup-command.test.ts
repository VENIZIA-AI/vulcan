import { describe, expect, test } from 'bun:test';
import { RulesLookups } from '../../rules/common/index.ts';
import { RulesLookupCommand } from '../../rules/lookup-command.ts';

const describeOf = (command: string) => {
  return RulesLookupCommand.describe({ command });
};

describe('RulesLookupCommand.describe: a shell command that reads the rules', () => {
  test('vulcan rules get is a get', () => {
    expect(describeOf('bun node_modules/.bin/vulcan rules get V-C06-001')).toBe(RulesLookups.GET);
  });

  test('vulcan rules search with --get is a search-get', () => {
    expect(
      describeOf('bun node_modules/.bin/vulcan rules search "service class code" --get 3'),
    ).toBe(RulesLookups.SEARCH_GET);
  });

  test('vulcan rules search without --get is not a lookup', () => {
    expect(
      describeOf('bun node_modules/.bin/vulcan rules search "service class code"'),
    ).toBeUndefined();
  });

  test('vulcan rules list is not a lookup', () => {
    expect(describeOf('bun node_modules/.bin/vulcan rules list')).toBeUndefined();
  });

  test('a lookup chained with && or ; is read at its own step', () => {
    expect(describeOf('cd /repo && bun node_modules/.bin/vulcan rules get V-C06-001')).toBe(
      RulesLookups.GET,
    );
    expect(describeOf('cd /repo; bun node_modules/.bin/vulcan rules search "x" --get 3')).toBe(
      RulesLookups.SEARCH_GET,
    );
    expect(describeOf('git status && vulcan rules get V-B00-001')).toBe(RulesLookups.GET);
  });

  test('--get in a command piped after a search is not a lookup of the search', () => {
    expect(describeOf('vulcan rules search "a" | grep --get')).toBeUndefined();
  });

  test('rules get with no vulcan before it is not a lookup', () => {
    expect(describeOf('rules get V-C06-001')).toBeUndefined();
  });

  test.each([
    ['a commit message that names it', 'git commit -m "vulcan rules get"'],
    ['a quoted --get', 'vulcan rules search "x --get 3"'],
    ['--get on a new line', 'vulcan rules search "x"\n--get 3'],
    ['echo of the words', 'echo vulcan rules get'],
  ])('%s is not a lookup', (_name, command) => {
    expect(describeOf(command)).toBeUndefined();
  });

  test.each([
    ['a quoted word with a semicolon', 'vulcan rules search "a; b" --get 3'],
    ['a redirect before --get', 'vulcan rules search x 2>&1 --get 3'],
  ])('%s is a search-get', (_name, command) => {
    expect(describeOf(command)).toBe(RulesLookups.SEARCH_GET);
  });

  test.each([
    ['a quoted program name', '"vulcan" rules get V-C06-001'],
    [
      'a script path run by bun',
      'bun ./node_modules/@venizia/vulcan/bin/vulcan.ts rules get V-C06-001',
    ],
  ])('%s is a get', (_name, command) => {
    expect(describeOf(command)).toBe(RulesLookups.GET);
  });
});
