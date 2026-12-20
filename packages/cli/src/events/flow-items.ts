import type { IEvent, IEventItem } from './common/index.ts';

/** The steps and the checks of one flow line, each item with its number. */
export interface IFlowItems {
  steps: IEventItem[];
  checks: IEventItem[];
}

/**
 * The numbers of the steps and checks of a flow: one sequence for both, given by VULCAN. The one rule for the page, the
 * command line and the reminder, so the three never name one item by two numbers.
 */
export class FlowItems {
  /**
   * The lists with a number on every item: the numbers they carry when each item has one and no two share one; else its
   * place in the line, the steps first, then the checks. An earlier release writes no number.
   */
  static numbered(opts: { steps?: IEventItem[]; checks?: IEventItem[] }): IFlowItems {
    const steps = opts.steps ?? [];
    const checks = opts.checks ?? [];
    const own = [...steps, ...checks].flatMap(({ n }) => {
      return n === undefined ? [] : [n];
    });

    if (own.length === steps.length + checks.length && new Set(own).size === own.length) {
      return { steps, checks };
    }

    return {
      steps: steps.map((item, at) => {
        return { ...item, n: at + 1 };
      }),
      checks: checks.map((item, at) => {
        return { ...item, n: steps.length + at + 1 };
      }),
    };
  }

  /** The highest number any of these lines of one flow gave or showed, 0 when none: the next item comes after it. */
  static highest(opts: { lines: IEvent[] }): number {
    return opts.lines.reduce((highest, line) => {
      const { steps, checks } = FlowItems.numbered(line);

      return Math.max(
        highest,
        line.used ?? 0,
        ...[...steps, ...checks].map(({ n }) => {
          return n ?? 0;
        }),
      );
    }, 0);
  }

  /** The items as a message lists them: `1 Token (done), 3 Docs`. */
  static listed(opts: { items: IEventItem[] }): string {
    return opts.items
      .map(({ n, text, done }) => {
        return `${n ?? '?'} ${text}${done ? ' (done)' : ''}`;
      })
      .join(', ');
  }
}
