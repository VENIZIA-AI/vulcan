import { describe, expect, test } from 'bun:test';
import { RulesLookups } from '../../rules/common/index.ts';
import { RulesLookupCommand } from '../../rules/lookup-command.ts';

const describeOf = (command: string) => {
  return RulesLookupCommand.describe({ command });
};

describe('RulesLookupCommand.describe: a shell command that reads the rules', () => {
  test('vulcan rules get is a get', () => {
    expect(describeOf('bun node_modules/.bin/vulcan rules get V-C-01')).toBe(RulesLookups.GET);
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
    expect(describeOf('cd /repo && bun node_modules/.bin/vulcan rules get V-C-01')).toBe(
      RulesLookups.GET,
    );
    expect(describeOf('cd /repo; bun node_modules/.bin/vulcan rules search "x" --get 3')).toBe(
      RulesLookups.SEARCH_GET,
    );
    expect(describeOf('git status && vulcan rules get V-B-03')).toBe(RulesLookups.GET);
  });

  test('--get in a command piped after a search is not a lookup of the search', () => {
    expect(describeOf('vulcan rules search "a" | grep --get')).toBeUndefined();
  });

  test('rules get with no vulcan before it is not a lookup', () => {
    expect(describeOf('rules get V-C-01')).toBeUndefined();
  });
});
