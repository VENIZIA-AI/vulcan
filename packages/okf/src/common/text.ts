/** Text helpers that more than one folder of okf needs. Not part of the package's exports. */
export class TextValue {
  static messageOf(opts: { error: unknown }): string {
    return opts.error instanceof Error ? opts.error.message : String(opts.error);
  }

  /** The value when it is a string, else the fallback. */
  static stringOr(opts: { value: unknown; fallback: string }): string {
    return typeof opts.value === 'string' ? opts.value : opts.fallback;
  }

  /** The text as a regular expression that matches exactly itself. */
  static escapeLiteral(opts: { text: string }): string {
    return opts.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}
