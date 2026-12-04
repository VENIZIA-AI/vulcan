/**
 * A step that may throw, answered by a fallback when it does: the shape of a catch whose only answer is a value.
 * It imports nothing, so the guard hooks load it with no other package resolvable. A path probe never goes through
 * it: `lstatSync(p, { throwIfNoEntry: false })` and `existsSync` answer those directly.
 */
export class Fallback {
  /** What `read` returns, or `orElse` when it throws. */
  static of<TValue, TOrElse>(opts: { read: () => TValue; orElse: TOrElse }): TValue | TOrElse {
    try {
      return opts.read();
    } catch {
      return opts.orElse;
    }
  }
}
