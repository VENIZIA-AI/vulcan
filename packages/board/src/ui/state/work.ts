import { BoardConstants, BoardStates, FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IFlowTokenRow, IFoldedFlow } from '@venizia/vulcan/board/shared';
import { BoardUiConstants } from '../common/constants.ts';
import type { IFlowView, TTranslate } from '../common/types.ts';
import { BoardTime } from './time.ts';
import { BoardView } from './view.ts';

/** The four counts of a flow, an agent or a model. */
type TTokenCounts = Omit<IFlowTokenRow, 'name'>;

/** States where a quiet flow is expected: it waits on the owner, or is not started. */
const NEVER_STALE: string[] = [BoardStates.ASK, BoardStates.TODO];
const STALE_MS = BoardUiConstants.STALE_HOURS * FlowFoldConstants.HOUR_MS;
const SET_STATES = [BoardStates.DOING, BoardStates.DONE, BoardStates.WAITING, BoardStates.DROPPED];

/** The facts of a work item the table and the detail draw. */
export class BoardWork {
  /** What stands where a figure is not known. */
  static readonly UNKNOWN = '—';

  /** The `vulcan flow set` commands of a flow, one per state it can be set to; none when its id is not a flow id. */
  static setCommandsOf(opts: { id: string }): { state: string; command: string }[] {
    return BoardConstants.FLOW_ID.test(opts.id)
      ? SET_STATES.map((state) => ({
          state,
          command: `bun node_modules/.bin/vulcan flow set ${opts.id} ${state}`,
        }))
      : [];
  }

  /** The line that records the owner's answer to a question of a flow: the flow goes on, the answer in `--next`. */
  static answerCommandOf(opts: { id: string }): string | undefined {
    return BoardConstants.FLOW_ID.test(opts.id)
      ? `bun node_modules/.bin/vulcan flow set ${opts.id} ${BoardStates.DOING} --next '<the answer>'`
      : undefined;
  }

  /** The newest line of the flow that is not plumbing, its own `flow` lines (a step ticked) included. */
  static lastAt(opts: { flow: IFoldedFlow }): string {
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
  static stepOf(opts: { flow: IFoldedFlow }): { at: number; text: string } | undefined {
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
  static saidNote(opts: { flow: IFoldedFlow; now: number; t: TTranslate }): string {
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
  static isStale(opts: { flow: IFoldedFlow; now: number }): boolean {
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

  /** The work items: no Unsorted, done only for `DONE_DAYS`, no dropped flow; with an agent, the flows it holds or has a line in. */
  static listOf(opts: { views: IFlowView[]; agent: string | null; now: number }): IFlowView[] {
    const { agent, now } = opts;

    return opts.views.filter(
      (view) =>
        view.flow.id !== FlowFoldConstants.UNSORTED &&
        (view.flow.state !== BoardStates.DONE ||
          BoardTime.isWithin({
            // A flow just stated done may have had no other line for long.
            iso: [view.last.ts, view.flow.said?.at ?? ''].sort().at(-1) ?? view.last.ts,
            now,
            days: BoardUiConstants.DONE_DAYS,
          })) &&
        view.flow.state !== BoardStates.DROPPED &&
        (agent === null || BoardView.involves({ view, name: agent })),
    );
  }
}
