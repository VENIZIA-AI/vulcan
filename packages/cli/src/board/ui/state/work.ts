import { BoardConstants, BoardStates } from '../../common/index.ts';
import type { IBoardFlow, IBoardTokenRow } from '../../common/index.ts';
import { BoardUiConstants } from '../common/constants.ts';
import type { IFlowView, TTranslate, TWorkColumn } from '../common/types.ts';
import { BoardAgentInfo } from './agent-info.ts';
import { BoardTime } from './time.ts';
import { BoardView } from './view.ts';

/** The four counts of a flow, an agent or a model. */
type TTokenCounts = Omit<IBoardTokenRow, 'name'>;

/** What writes a second line under a token figure. */
interface ITokenNote {
  counts: TTokenCounts;
  format: (value: number) => string;
  translate: (key: string) => string;
}

/**
 * A column and its direction; `undefined` is the default order: active flows before parked and done ones, then the work
 * order (a flow with none is last), then needs you first, then the latest update.
 */
export type TWorkSort = { column: TWorkColumn; descending: boolean } | undefined;

/** The table columns, in their order. */
export const WORK_COLUMNS: TWorkColumn[] = [
  'order',
  'code',
  'title',
  'step',
  'state',
  'holder',
  'steps',
  'pr',
  'read',
  'written',
  'due',
  'updated',
];

export interface IWorkFilter {
  /** The picked agent: the flows it holds or has a line in. */
  agent: string | null;
  repo: string | null;
  state: string | null;
  staleOnly: boolean;
}

/** States where a quiet flow is expected: it waits on the owner, or is not started. */
const NEVER_STALE: string[] = [BoardStates.ASK, BoardStates.TODO];
/** Columns whose first click sorts the largest or newest first. */
const DESCENDING_FIRST = new Set<TWorkColumn>(['read', 'written', 'updated']);
const DEFAULT_SORT = 'default';
const STALE_MS = BoardUiConstants.STALE_HOURS * BoardConstants.HOUR_MS;

/** The work items every view draws: the same set, filtered and ordered the same way. */
export class BoardWork {
  /** What stands where a figure is not known. */
  static readonly UNKNOWN = '—';

  /** What the stale mark and its filter say when pointed at. */
  static staleTip(opts: { t: TTranslate }): string {
    return `${opts.t('it.staleTip')} ${BoardUiConstants.STALE_HOURS}${opts.t(' giờ')}`;
  }

  /** The newest line of the flow that is not plumbing, its own `flow` lines (a step ticked) included. */
  static lastAt(opts: { flow: IBoardFlow }): string {
    return opts.flow.events.reduce(
      (newest, event) => (!event.plumbing && event.ts > newest ? event.ts : newest),
      '',
    );
  }

  /** When the flow last moved, for the page: its newest line that is not plumbing, else its last line. */
  static updatedAt(opts: { view: IFlowView }): string {
    return BoardWork.lastAt({ flow: opts.view.flow }) || opts.view.last.ts;
  }

  /** The first step still open, as `3: test (2/7)`, its number first; the last one with all done; `undefined` with no steps. */
  static stepOf(opts: { flow: IBoardFlow }): { at: number; text: string } | undefined {
    const steps = opts.flow.steps ?? [];
    const open = steps.findIndex((step) => !step.done);
    const at = open === -1 ? steps.length : open + 1;
    const step = steps[at - 1];

    const count = `${at}/${steps.length}`;

    return step === undefined
      ? undefined
      : {
          at,
          text:
            step.n === undefined ? `${count}: ${step.text}` : `${step.n}: ${step.text} (${count})`,
        };
  }

  /** Who stated the state and how long ago; a state read from the lines says it is a guess. */
  static saidNote(opts: { flow: IBoardFlow; now: number; t: TTranslate }): string {
    const { said } = opts.flow;

    if (said === undefined) {
      return opts.t('st.guessed');
    }

    const at = BoardTime.statedAt(said);

    return at === undefined
      ? said.by
      : `${said.by} · ${BoardTime.ago({ iso: at, now: opts.now, translate: opts.t })}`;
  }

  /**
   * A flow with a step still open and no line for `STALE_HOURS`, where that is not expected: it is not over, does not
   * ask the owner, is not merely planned, and nobody stated that it waits.
   */
  static isStale(opts: { flow: IBoardFlow; now: number }): boolean {
    const { flow } = opts;
    const last = BoardWork.lastAt({ flow });

    return (
      !flow.closed &&
      !NEVER_STALE.includes(flow.state) &&
      !(flow.state === BoardStates.WAITING && flow.said !== undefined) &&
      (flow.steps ?? []).some((step) => !step.done) &&
      last !== '' &&
      opts.now - Date.parse(last) >= STALE_MS
    );
  }

  /** Everything a model read: the input outside the cache, plus what it read from the cache and wrote to it. */
  static readOf(opts: { counts: TTokenCounts }): number {
    const { counts } = opts;

    return counts.input + counts.cacheRead + counts.cacheWrite;
  }

  /** The whole per cent of what was read that came from the cache, rounded down; `undefined` when nothing was read. */
  static cacheShareOf(opts: { counts: TTokenCounts }): number | undefined {
    const read = BoardWork.readOf(opts);

    return read === 0 ? undefined : Math.floor((opts.counts.cacheRead * 100) / read);
  }

  /** Under Read: what did not come from the cache, and the share that did; empty when nothing was read. */
  static readNote(opts: ITokenNote): string {
    const { counts } = opts;
    const share = BoardWork.cacheShareOf({ counts });

    return share === undefined
      ? ''
      : `${opts.format(counts.input + counts.cacheWrite)} · ${share}% ${opts.translate('tk.fromCache')}`;
  }

  /** Under Written: the thinking part and its share of the output that reports it; unknown, never zero, when none does. */
  static writtenNote(opts: ITokenNote): string {
    const { thinking, thinkingOf } = opts.counts;

    if (thinking === undefined || thinkingOf === undefined || thinkingOf === 0) {
      return BoardWork.UNKNOWN;
    }

    const share = Math.floor((thinking * 100) / thinkingOf);

    return `${opts.format(thinking)} · ${share}% ${opts.translate('tk.thinking')}`;
  }

  /** The repositories the flows name, sorted. */
  static reposOf(opts: { views: IFlowView[] }): string[] {
    return [
      ...new Set(
        opts.views.flatMap((view) => (view.flow.repo === undefined ? [] : [view.flow.repo])),
      ),
    ].sort();
  }

  /** The work items: no Unsorted, done only for `DONE_DAYS`, dropped only when filtered for, then the filter. */
  static listOf(opts: { views: IFlowView[]; filter: IWorkFilter; now: number }): IFlowView[] {
    const { filter, now } = opts;

    return opts.views.filter(
      (view) =>
        view.flow.id !== BoardConstants.UNSORTED &&
        (view.flow.state !== BoardStates.DONE ||
          BoardTime.isWithin({
            // A flow just stated done may have had no other line for long.
            iso: [view.last.ts, view.flow.said?.at ?? ''].sort().at(-1) ?? view.last.ts,
            now,
            days: BoardUiConstants.DONE_DAYS,
          })) &&
        (view.flow.state !== BoardStates.DROPPED || filter.state === BoardStates.DROPPED) &&
        (filter.agent === null || BoardView.involves({ view, name: filter.agent })) &&
        (filter.repo === null || view.flow.repo === filter.repo) &&
        (filter.state === null || view.flow.state === filter.state) &&
        (!filter.staleOnly || BoardWork.isStale({ flow: view.flow, now })),
    );
  }

  /** The value a column sorts by; `undefined` sorts last in both directions. */
  static valueOf(opts: { view: IFlowView; column: TWorkColumn }): string | number | undefined {
    const { flow } = opts.view;

    switch (opts.column) {
      case 'order': {
        return flow.order;
      }

      case 'code': {
        return flow.id;
      }

      case 'title': {
        return flow.title;
      }

      case 'step': {
        return BoardWork.stepOf({ flow })?.text;
      }

      case 'state': {
        return BoardStates.ORDER.indexOf(flow.state);
      }

      case 'holder': {
        return opts.view.holder;
      }

      case 'steps': {
        const steps = flow.steps ?? [];

        return steps.length === 0
          ? undefined
          : steps.filter((step) => step.done).length / steps.length;
      }

      case 'pr': {
        return BoardAgentInfo.prsOf({ events: opts.view.evs })
          .map((pr) => BoardAgentInfo.labelOf({ pr }))
          .at(0);
      }

      case 'read': {
        return flow.tokens === undefined ? undefined : BoardWork.readOf({ counts: flow.tokens });
      }

      case 'written': {
        return flow.tokens?.output;
      }

      case 'due': {
        return flow.due;
      }

      default: {
        return BoardWork.updatedAt({ view: opts.view });
      }
    }
  }

  /**
   * The default order (active before settled, the work order with none last, needs you first, then the latest update),
   * then by the column when one is set. Each key is worked out once; a value that is missing or empty is last in both
   * directions, and ties keep the default order.
   */
  static sortOf(opts: { views: IFlowView[]; sort: TWorkSort }): IFlowView[] {
    const { sort } = opts;
    const byDefault = opts.views
      .map((view) => ({
        view,
        settled: Number(view.flow.closed),
        place: view.flow.place ?? Number.POSITIVE_INFINITY,
        you: Number(view.flow.state === BoardStates.ASK),
        updated: BoardWork.updatedAt({ view }),
      }))
      .sort(
        (left, right) =>
          left.settled - right.settled ||
          (left.place === right.place ? 0 : left.place < right.place ? -1 : 1) ||
          right.you - left.you ||
          right.updated.localeCompare(left.updated),
      )
      .map((entry) => entry.view);

    if (sort === undefined) {
      return byDefault;
    }

    const sign = sort.descending ? -1 : 1;
    const keyed = byDefault.map((view) => {
      const value = BoardWork.valueOf({ view, column: sort.column });

      return { view, value: value === '' ? undefined : value };
    });

    return keyed
      .sort((left, right) => {
        const a = left.value;
        const b = right.value;

        if (a === undefined || b === undefined) {
          return Number(a === undefined) - Number(b === undefined);
        }

        const order =
          typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a).localeCompare(String(b), undefined, { numeric: true });

        return sign * order;
      })
      .map((entry) => entry.view);
  }

  /** The sort after a click on `column`: its first direction, then the other, then the default order. */
  static nextSort(opts: { sort: TWorkSort; column: TWorkColumn }): TWorkSort {
    const { sort, column } = opts;
    const first = DESCENDING_FIRST.has(column);

    if (sort?.column !== column) {
      return { column, descending: first };
    }

    return sort.descending === first ? { column, descending: !first } : undefined;
  }

  /** The sort as the browser keeps it: `column:asc`, `column:desc` or `default`. */
  static sortKeyOf(opts: { sort: TWorkSort }): string {
    const { sort } = opts;

    return sort === undefined ? DEFAULT_SORT : `${sort.column}:${sort.descending ? 'desc' : 'asc'}`;
  }

  static sortFromKey(opts: { key: string }): TWorkSort {
    const [column, direction] = opts.key.split(':');
    const known = WORK_COLUMNS.find((one) => one === column);

    return known === undefined ? undefined : { column: known, descending: direction === 'desc' };
  }

  /** Every value `sortKeyOf` can give: what a stored sort may be. */
  static sortKeys(): string[] {
    return [DEFAULT_SORT, ...WORK_COLUMNS.flatMap((column) => [`${column}:asc`, `${column}:desc`])];
  }
}
