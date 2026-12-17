import { ConstClass } from '@venizia/ignis-helpers/common';
import type { TConstValue } from '@venizia/ignis-helpers/common';
import { NeedRisks } from './lists.ts';
import type { INeedRow } from './lists.ts';

/** How urgent the needs of the owner are: nothing, a question or a pull request to merge, or something stuck. */
export class AttentionStates extends ConstClass {
  static readonly CALM = 'calm';
  static readonly ASKED = 'asked';
  static readonly STUCK = 'stuck';
}

export type TAttention = TConstValue<typeof AttentionStates>;

/** The design tokens the icon takes its colours from: ok, wait and fail. */
export const ATTENTION_TOKENS: Record<TAttention, string> = {
  [AttentionStates.CALM]: '--ok',
  [AttentionStates.ASKED]: '--wait',
  [AttentionStates.STUCK]: '--fail',
};

/** What the tab says about the needs of the owner: its title, its icon and which needs are new. */
export class BoardAttention {
  /** The worst state among the needs: a red pull request or a blocked flow, else any need, else calm. */
  static worstOf(opts: { needs: INeedRow[] }): TAttention {
    if (
      opts.needs.some((need) => {
        return need.risk === NeedRisks.RED || need.risk === NeedRisks.BLOCKED;
      })
    ) {
      return AttentionStates.STUCK;
    }

    return opts.needs.length > 0 ? AttentionStates.ASKED : AttentionStates.CALM;
  }

  /** The title of the tab, `[! 3] Board` while three things need the owner, the plain title when none does. */
  static titleOf(opts: { title: string; count: number }): string {
    return opts.count > 0 ? `[! ${opts.count}] ${opts.title}` : opts.title;
  }

  /** A small round icon in the colour given for the state, as an image address a `link` can hold. */
  static iconOf(opts: { worst: TAttention; colours: Record<TAttention, string> }): string {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="${opts.colours[opts.worst]}"/></svg>`;

    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  /** The colour of each state, read from the design tokens of the page through `read`, which takes a token name. */
  static coloursOf(opts: { read: (token: string) => string }): Record<TAttention, string> {
    return {
      [AttentionStates.CALM]: opts.read(ATTENTION_TOKENS[AttentionStates.CALM]),
      [AttentionStates.ASKED]: opts.read(ATTENTION_TOKENS[AttentionStates.ASKED]),
      [AttentionStates.STUCK]: opts.read(ATTENTION_TOKENS[AttentionStates.STUCK]),
    };
  }

  /** The needs whose id is not in `seen`: the ones that are new since the last look. */
  static freshOf(opts: { needs: INeedRow[]; seen: Set<string> }): INeedRow[] {
    return opts.needs.filter((need) => {
      return !opts.seen.has(need.id);
    });
  }
}
