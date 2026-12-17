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

  /** Whether a word is an option that gives the program code to run, attached (`--eval=x`) or not. */
  private static isCodeOption(opts: { word: string }): boolean {
    return (
      OwnerWords.CODE_OPTIONS.has(opts.word) || /^--(?:eval|print)=|^-(?:pe|ep)$/.test(opts.word)
    );
  }

  /** The first words of the commands only the owner runs, which a script is given. */
  private static readonly SCOPES: ReadonlySet<string> = new Set([
    'config',
    'migrate',
    'event',
    'check',
    'board',
  ]);

  /**
   * Where the script of `bun` or `node` stands when the shell makes its name, so it may be vulcan: a word the shell makes that
   * a scope of the owner's commands follows. No option is taken apart, as one that takes a value cannot be told from one that
   * does not. -1 when there is none, and when the program is given code to run (`bun -e CODE`), whose words are no script.
   */
  static madeScriptAt(opts: { name: string; args: readonly string[] }): number {
    if (!OwnerWords.SCRIPT_RUNNERS.has(opts.name)) {
      return -1;
    }

    const at = opts.args.findIndex((word, index) => {
      return OwnerWords.isMade({ word }) && OwnerWords.SCOPES.has(opts.args[index + 1] ?? '');
    });

    // Only an option before the script is code to run; one after it is an argument of the script.
    return at !== -1 &&
      !opts.args.slice(0, at).some((word) => {
        return OwnerWords.isCodeOption({ word });
      })
      ? at
      : -1;
  }
}
