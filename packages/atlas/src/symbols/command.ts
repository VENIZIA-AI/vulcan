import { AtlasSymbols } from './generator.ts';

/** `vulcan atlas symbols`: prints the symbol records, a debug view. */
export class SymbolsCommand {
  static async run(opts: { command?: string }): Promise<number> {
    // A flag is ignored, as it always was; a word is a subcommand that does not exist.
    if (opts.command !== undefined && !opts.command.startsWith('-')) {
      console.error(`usage: vulcan atlas symbols (no subcommand: '${opts.command}' is not one)`);

      return 2;
    }

    const table = await AtlasSymbols.render();

    process.stdout.write(table);

    return 0;
  }
}
