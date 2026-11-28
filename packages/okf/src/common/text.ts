/** Text helpers that more than one folder of okf needs. Not part of the package's exports. */
export class TextValue {
  static messageOf(opts: { error: unknown }): string {
    return opts.error instanceof Error ? opts.error.message : String(opts.error);
  }
}
