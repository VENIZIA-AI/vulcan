import type { IFlowEvent } from '@venizia/vulcan/board/shared';
import { BoardTables } from '../common/constants.ts';
import type { TTranslate } from '../common/types.ts';

/** What one `flow` line changed; a line says its flow whole, so a field it repeats is no change. */
export interface IFlowChange {
  event: IFlowEvent;
  title?: string;
  /** `from` is not there for the first state a flow was given. */
  state?: { from?: string; to: string };
  steps?: { done: number; total: number };
  /** An empty text means the next step was cleared. */
  next?: string;
}

/** The `flow` lines of a flow read as a history of changes. */
export class BoardFlowChanges {
  /** Oldest first, each with what it changed from the lines before it; a line that changed nothing is left out. */
  static of(opts: { events: IFlowEvent[] }): IFlowChange[] {
    let title: string | undefined;
    let state: string | undefined;
    let steps: string | undefined;
    let next: string | undefined;

    return opts.events
      .filter((event) => {
        return event.isTitle === true;
      })
      .sort((left, right) => {
        return left.ts.localeCompare(right.ts);
      })
      .flatMap((event) => {
        const change: IFlowChange = { event };
        const said = event.said?.state;
        const counted = event.steps && {
          done: event.steps.filter((step) => {
            return step.done;
          }).length,
          total: event.steps.length,
        };

        if (event.summary !== title) {
          change.title = event.summary;
          title = event.summary;
        }

        if (said !== undefined && said !== state) {
          change.state = { ...(state === undefined ? {} : { from: state }), to: said };
          state = said;
        }

        const listed = event.steps
          ?.map((step) => {
            return `${step.done ? 'x' : '-'} ${step.text}`;
          })
          .join('\n');

        if (counted && listed !== steps) {
          change.steps = counted;
          steps = listed;
        }

        if (event.next !== next) {
          change.next = event.next ?? '';
          next = event.next;
        }

        return Object.keys(change).length > 1 ? [change] : [];
      });
  }

  /** The changes of one line, as one text. */
  static textOf(opts: { change: IFlowChange; translate: TTranslate }): string {
    const { change, translate } = opts;

    const word = (state: string): string => {
      return translate(BoardTables.STATE_TEXT[state] ?? state);
    };

    const { state, steps } = change;

    return [
      change.title,
      state &&
        (state.from === undefined ? word(state.to) : `${word(state.from)} → ${word(state.to)}`),
      steps && `${translate('col.steps')} ${steps.done}/${steps.total}`,
      change.next !== undefined &&
        `${translate('dt.next')}: ${change.next === '' ? '-' : change.next}`,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  /** Every line of a flow as its list shows it: a `flow` line says what it changed, and one that changed nothing is gone. */
  static linesOf(opts: { events: IFlowEvent[]; translate: TTranslate }): IFlowEvent[] {
    const texts = new Map(
      BoardFlowChanges.of(opts).map((change) => {
        return [change.event.id, BoardFlowChanges.textOf({ change, translate: opts.translate })];
      }),
    );

    return opts.events.flatMap((event) => {
      if (event.isTitle !== true) {
        return [event];
      }

      const summary = texts.get(event.id);

      return summary === undefined ? [] : [{ ...event, summary }];
    });
  }
}
