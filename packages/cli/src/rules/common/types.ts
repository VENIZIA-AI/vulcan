import type { TConstValue } from '../../common/index.ts';
import type { RulesLookups } from './constants.ts';

/** One choice of a slot rule; `settings` merge into `.claude/settings.json` when it is chosen. */
interface ISlotOption {
  text: string;
  settings?: Record<string, unknown>;
}

/** A base rule whose wording each project picks from fixed options (`base/slots.json`). */
export interface ISlot {
  options: Record<string, ISlotOption>;
}

/** One shipped rule, read from its file `base/rules/<group>/<topic>/<ID>.md`. */
export interface IRuleFile {
  id: string;
  /** The IDs the rule had before it moved; each resolves to this rule. */
  aliases: string[];
  title: string;
  description: string;
  group: string;
  topic: string;
  /** The "Enforced by" text, verbatim. */
  enforcement: string;
  /** The packs that hold this rule; none for a base rule, which every project follows. */
  packs: string[];
  /** The rule itself: the first paragraph after the title, on one line. */
  sentence: string;
  /** The whole body with runs of whitespace collapsed, so a phrase is found wherever the file wraps it. */
  body: string;
}

export type TRulesLookup = TConstValue<typeof RulesLookups>;
