import type { IRulesShare } from '@venizia/vulcan/board/shared';

/** How the page says whether the agents looked the rules up. */
export class BoardRules {
  /** `claude 3/4 (75%)`: sessions that looked up the rules over sessions told to; `n/a` when no session was told (Antigravity has no such line). */
  static label(opts: { share: IRulesShare }): string {
    const { agent, shown, read } = opts.share;

    return shown === 0
      ? `${agent} n/a`
      : `${agent} ${read}/${shown} (${Math.round((read / shown) * 100)}%)`;
  }

  /** The labels of every agent, joined; empty when the log has no such line. */
  static line(opts: { shares: IRulesShare[] }): string {
    return opts.shares
      .map((share) => {
        return BoardRules.label({ share });
      })
      .join(' · ');
  }
}
