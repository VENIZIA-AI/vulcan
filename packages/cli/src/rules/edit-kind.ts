/** What a file edit is, by its path alone: the lookup of the rules it asks for. */
export class RuleEditKind {
  /** The kinds in the order they are tried: a test file in a `src` folder is a test, not server code. */
  private static readonly KINDS: readonly { kind: string; query: string; is: RegExp }[] = [
    {
      kind: 'test',
      query: 'write tests',
      is: /(?:\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)__tests__\/)/,
    },
    { kind: 'migration', query: 'database migration', is: /(?:^|\/)migrations?\// },
    { kind: 'config', query: 'config file', is: /(?:\.config\.[cm]?[jt]s$|(?:^|\/)\.configs\/)/ },
    { kind: 'react', query: 'react component hook', is: /\.[jt]sx$/ },
    { kind: 'server', query: 'service class code', is: /(?:^|\/)src\/.*\.[cm]?[jt]s$/ },
  ];

  /** The kind of the file at `path`, or `undefined` for a file that asks for no lookup (docs, JSON, anything else). */
  static of(opts: { path: string }): { kind: string; query: string } | undefined {
    const normal = opts.path.replaceAll('\\', '/');
    const found = RuleEditKind.KINDS.find((entry) => {
      return entry.is.test(normal);
    });

    return found === undefined ? undefined : { kind: found.kind, query: found.query };
  }
}
