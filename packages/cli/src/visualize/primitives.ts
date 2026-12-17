import { z } from 'zod';
import { VisualizeLimits } from './constants.ts';

/** The zod pieces every schema of a page spec is built from. */
export class SpecPrimitives {
  /** One line of plain text: no markup is interpreted anywhere, it is all escaped. */
  static readonly text = (opts: { max: number }) => {
    return z
      .string()
      .max(opts.max)
      .regex(/^(?=.*\S)[^\p{Cc}\u202A-\u202E\u2066-\u2069]+$/u, 'one line of text, not blank');
  };

  /** A closed set as a pattern, so the printed JSON Schema says the same as the renderer. */
  static readonly choice = (opts: { set: Iterable<string> }) => {
    return z
      .string()
      .regex(new RegExp(`^(${[...opts.set].join('|')})$`), `one of: ${[...opts.set].join(', ')}`);
  };

  /** The id of a box, a step or a part. */
  static readonly ID = z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/, 'lowercase letters, digits and -, at most 32');

  /** A row or a column of a figure's grid. */
  static readonly GRID = z
    .number()
    .int()
    .min(0)
    .max(VisualizeLimits.MAX_GRID - 1);
}
