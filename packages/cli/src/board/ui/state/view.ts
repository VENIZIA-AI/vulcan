import { EventActorNames } from '../../../events/common/actor-names.ts';
import type { IBoardData } from '../../common/index.ts';
import type { IBoardAgent, IBoardEvent, IBoardFlow } from '../../../events/fold/types.ts';
import { BoardKinds, BoardSources } from '../../../events/fold/constants.ts';
import { BoardEntryTypes, BoardUiConstants } from '../common/constants.ts';
import type {
  IAgentRow,
  TBoardViewEvent,
  TEntryType,
  IFlowView,
  TTranslate,
} from '../common/types.ts';
import { BoardTime } from './time.ts';
import { BoardFoldConstants } from '../../../events/fold/constants.ts';

/** The entry type of a line by its kind; a kind not named here is `OTHER`. */
const ENTRY_TYPES: Record<string, TEntryType> = {
  [BoardKinds.FLOW]: BoardEntryTypes.FLOWS,
  [BoardKinds.NOTE]: BoardEntryTypes.NOTES,
  [BoardKinds.DECISION]: BoardEntryTypes.DECISIONS,
  [BoardKinds.MSG]: BoardEntryTypes.COMMENTS,
  [BoardKinds.REVIEW]: BoardEntryTypes.COMMENTS,
};
/** The order the header names them in. */
const ENTRY_ORDER: TEntryType[] = [
  BoardEntryTypes.FLOWS,
  BoardEntryTypes.NOTES,
  BoardEntryTypes.DECISIONS,
  BoardEntryTypes.COMMENTS,
  BoardEntryTypes.OTHER,
];

/** What the page draws, worked out from the data of a board. */
export class BoardView {
  /** Older first; lines of one moment keep their order. */
  static byTime(left: IBoardEvent, right: IBoardEvent): number {
    if (left.ts === right.ts) {
      return 0;
    }

    return left.ts < right.ts ? -1 : 1;
  }

  /** What a flow that asks the owner asks: its next step where the state is stated, else the line that asked. */
  static askOf(opts: { view: IFlowView | undefined }): string | undefined {
    const { view } = opts;

    return view?.lastAsk === undefined
      ? undefined
      : ((view.flow.said === undefined ? undefined : view.flow.next) ?? view.lastAsk.summary);
  }

  /** The lines newer than `lastSeen` by entry type, in the header's order; a type with none is left out. */
  static newByEntry(opts: {
    views: IFlowView[];
    lastSeen: string;
  }): { entryType: TEntryType; count: number }[] {
    const counts = new Map<TEntryType, number>();

    for (const view of opts.views) {
      for (const event of view.evs) {
        if (event.ts > opts.lastSeen) {
          const entryType = ENTRY_TYPES[event.kind] ?? BoardEntryTypes.OTHER;

          counts.set(entryType, (counts.get(entryType) ?? 0) + 1);
        }
      }
    }

    return ENTRY_ORDER.flatMap((entryType) => {
      const count = counts.get(entryType) ?? 0;

      return count === 0 ? [] : [{ entryType, count }];
    });
  }

  /** Whether an agent holds the flow or has a line in it. */
  static involves(opts: { view: IFlowView; name: string }): boolean {
    return (
      opts.view.holder === opts.name ||
      opts.view.evs.some((event) => event.actor === opts.name || event.to === opts.name)
    );
  }

  /** The lines of a flow as drawn: plumbing only when asked for. */
  static linesOf(opts: { flow: IBoardFlow; showAll: boolean }): TBoardViewEvent[] {
    return opts.flow.events.filter((event) => opts.showAll || !event.plumbing);
  }

  static eventsOf(opts: { data: IBoardData; showAll: boolean }): TBoardViewEvent[] {
    return opts.data.flows.flatMap((flow) => BoardView.linesOf({ flow, showAll: opts.showAll }));
  }

  /** The flows the list draws; a flow with no line to show is left out. */
  static flowsOf(opts: { data: IBoardData; showAll: boolean; lastSeen: string }): IFlowView[] {
    const views: IFlowView[] = [];

    for (const flow of opts.data.flows) {
      const evs = BoardView.linesOf({ flow, showAll: opts.showAll }).sort(BoardView.byTime);
      const last = evs.find((event) => event.id === flow.lastId) ?? evs.at(-1);

      if (last === undefined) {
        continue;
      }

      views.push({
        flow,
        holder: flow.holder,
        evs,
        last,
        lastAsk: evs.find((event) => event.id === flow.askId),
        noWork: !evs.some((event) => !event.plumbing && event.kind !== 'flow'),
        newCount: evs.filter((event) => event.ts > opts.lastSeen).length,
      });
    }

    return views;
  }

  /** The agent rows: everyone the log or the agents record names, the roster first, then by name. Nothing is left out. */
  static rowsOf(opts: {
    data: IBoardData;
    flows: IFlowView[];
    events: TBoardViewEvent[];
    translate: TTranslate;
    now: number;
  }): IAgentRow[] {
    const { data, flows, events, translate } = opts;
    const docs = data.agents;
    // A session with no name of its own is no agent, whatever it did: its commits and messages make no card either.
    const isShown = (name: string): boolean =>
      name !== '' &&
      name !== data.owner &&
      !BoardUiConstants.NOT_AGENTS.has(name) &&
      EventActorNames.isNamed({ actor: name });
    const listed = data.roster ?? [];
    const rank = (name: string): number =>
      listed.includes(name) ? listed.indexOf(name) : listed.length;
    const names = new Set([
      ...Object.keys(docs).filter(isShown),
      ...events
        .filter((e) => !BoardSources.HOSTS.has(e.source) && isShown(e.actor))
        .map((e) => e.actor),
    ]);

    return [...names]
      .map((name) => {
        const doc: IBoardAgent | undefined = docs[name];
        const lastLine = events
          .filter((event) => event.actor === name && !event.incoming)
          .sort(BoardView.byTime)
          .at(-1);
        const youFlow = flows.find(
          (view) =>
            view.flow.state === 'ask' &&
            (view.flow.said?.by ??
              view.evs.findLast((event) => event.actor !== data.owner)?.actor) === name,
        );
        // Only the rules of the lines block an agent: a failed check on a flow nobody stated a state for.
        const blockedFlow = flows.find(
          (v) =>
            v.flow.said === undefined &&
            v.flow.state === 'waiting' &&
            !v.flow.closed &&
            v.holder === name,
        );
        const runFlow = flows.find((v) => v.flow.state === 'doing' && v.holder === name);
        // With no flow it holds, only a flow it wrote the newest line of within the active gap: never an old line's flow.
        const recentFlow =
          lastLine !== undefined &&
          opts.now - Date.parse(lastLine.ts) <= BoardFoldConstants.ACTIVE_GAP_MS
            ? flows.find((v) => v.flow.id === lastLine.flowId && v.evs.at(-1)?.actor === name)
            : undefined;
        const lastAt =
          [doc?.checkedAt, lastLine?.ts]
            .filter((one) => one !== undefined)
            .sort()
            .at(-1) ?? null;
        // Working needs a line within the active gap: after a quiet spell the agent is idle, whatever its record says.
        const quiet =
          lastAt === null || opts.now - Date.parse(lastAt) > BoardFoldConstants.ACTIVE_GAP_MS;
        const st = BoardView.stateOf({ doc, blockedFlow, youFlow, runFlow, quiet });
        const said = BoardView.saidOf({ st, doc, lastLine, youFlow, translate });

        return {
          n: name,
          lastAt,
          st,
          ...(st === 'you' && youFlow?.lastAsk ? { ask: BoardView.askOf({ view: youFlow }) } : {}),
          flow: (blockedFlow ?? youFlow ?? runFlow ?? recentFlow)?.flow.id ?? null,
          ...said,
          key: `${lastLine?.id ?? lastLine?.ts ?? ''}|${doc?.checkedAt ?? ''}|${doc?.current ?? ''}`,
        };
      })
      .sort((left, right) => rank(left.n) - rank(right.n) || left.n.localeCompare(right.n));
  }

  private static stateOf(opts: {
    doc?: IBoardAgent;
    blockedFlow?: IFlowView;
    youFlow?: IFlowView;
    runFlow?: IFlowView;
    quiet: boolean;
  }): IAgentRow['st'] {
    if (opts.blockedFlow) {
      return 'blocked';
    }

    if (opts.youFlow) {
      return 'you';
    }

    return !opts.quiet && (opts.doc?.state === 'working' || opts.runFlow) ? 'working' : 'idle';
  }

  /** What a row says and since when: the ask that waits, a newer note of the agent, its last line, or nothing yet. */
  private static saidOf(opts: {
    st: IAgentRow['st'];
    doc?: IBoardAgent;
    lastLine?: TBoardViewEvent;
    youFlow?: IFlowView;
    translate: TTranslate;
  }): Pick<IAgentRow, 'text' | 'ts' | 'approx'> {
    const { st, doc, lastLine, youFlow, translate } = opts;
    const time = (iso?: string): number => (iso ? Date.parse(iso) || 0 : 0);
    const line = (event: TBoardViewEvent, text: string) => ({
      text,
      ts: event.ts,
      approx: BoardTime.isApproximate({ source: event.source }),
    });
    let said: Pick<IAgentRow, 'text' | 'ts' | 'approx'>;

    if (st === 'you' && youFlow?.lastAsk) {
      const asked = line(
        youFlow.lastAsk,
        `${translate('chờ anh: ')}${BoardView.askOf({ view: youFlow })}`,
      );

      // A stated question began when it was stated: the line shown may be a later one that repeats it.
      const stated = youFlow.flow.said;

      said = {
        ...asked,
        ts: stated === undefined ? asked.ts : (BoardTime.statedAt(stated) ?? null),
      };
    } else if (doc?.current && (!lastLine || time(doc.checkedAt) > time(lastLine.ts))) {
      said = { text: doc.current, ts: doc.since, approx: false };
    } else if (lastLine) {
      said = line(lastLine, lastLine.summary);
    } else {
      said = {
        text: doc?.current === '' || doc === undefined ? translate('chưa có việc') : doc.current,
        ts: doc?.since ?? null,
        approx: false,
      };
    }

    return st === 'idle' && !BoardUiConstants.IDLE_TEXT.test(said.text)
      ? { ...said, text: `${translate('rảnh · ')}${said.text}` }
      : said;
  }
}
