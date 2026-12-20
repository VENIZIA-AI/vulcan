/** What a module imports at run time: a type-only import or export brings no value, so no policy, and is left out. */
export class ImportSpecifiers {
  private static readonly transpiler = new Bun.Transpiler({ loader: 'ts' });

  /**
   * The specifiers of `text`, in order: static imports and re-exports, `import x = require()`, dynamic `import()` and
   * `require()` with a literal. Read by the Bun transpiler, which drops what is type-only: no compiler process starts.
   */
  static of(opts: { text: string }): string[] {
    return ImportSpecifiers.transpiler.scanImports(opts.text).map((entry) => {
      return entry.path;
    });
  }
}
