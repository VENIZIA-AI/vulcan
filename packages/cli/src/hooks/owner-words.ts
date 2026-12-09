/** The words the owner-only command rules read the same way. */
export class OwnerWords {
  /**
   * A word whose value the shell makes: a variable, a substitution, or a glob that expands to the name of a file. The
   * parser cuts an extended glob at its bracket, so `+(x)` arrives as a word that ends in `+`.
   */
  private static readonly EXPANSION = /[$`*?[]|[@+!](?:\(|$)/;

  /** The programs that are given a script to run, which may be vulcan. */
  private static readonly SCRIPT_RUNNERS: ReadonlySet<string> = new Set(['bun', 'node']);

  /** Whether the shell makes the value of a word. */
  static isMade(opts: { word: string | undefined }): boolean {
    return opts.word !== undefined && OwnerWords.EXPANSION.test(opts.word);
  }

  /** Options of `bun` and `node` whose next word is code to run, not a script. */
  private static readonly CODE_OPTIONS: ReadonlySet<string> = new Set([
    '-e',
    '--eval',
    '-p',
    '--print',
  ]);

  /** Options of `bun` and `node` whose next word is their value, not the script. */
  private static readonly VALUED_OPTIONS: ReadonlySet<string> = new Set([
    '-r',
    '--require',
    '--import',
    '--loader',
    '--preload',
    '--cwd',
    '--env-file',
    '--config',
    '-c',
    '--tsconfig-override',
    '--conditions',
    '-C',
  ]);

  /**
   * Where the script of `bun` or `node` stands when the shell makes its name, so it may be vulcan: the first argument
   * that is no option and no value of one, among the first four, `run` aside. -1 when it is not such a word, and when the
   * program is given code to run (`bun -e CODE`), whose words are no script.
   */
  static madeScriptAt(opts: { name: string; args: readonly string[] }): number {
    if (!OwnerWords.SCRIPT_RUNNERS.has(opts.name)) {
      return -1;
    }

    const first = opts.args.slice(0, 4);

    if (first.some((word) => OwnerWords.CODE_OPTIONS.has(word))) {
      return -1;
    }

    const at = first.findIndex(
      (word, index) =>
        !word.startsWith('-') &&
        word !== 'run' &&
        !OwnerWords.VALUED_OPTIONS.has(first[index - 1] ?? ''),
    );

    return at !== -1 && OwnerWords.isMade({ word: opts.args[at] }) ? at : -1;
  }
}
