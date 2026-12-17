import { EventActorNames, FlowFoldConstants, FlowSources } from '@venizia/vulcan/board/shared';
import type { IBoardData, IFlowAgent, IFlowEvent, IFoldedFlow } from '@venizia/vulcan/board/shared';
import { BoardUiConstants } from '../common/constants.ts';
import type { IAgentRow, IFlowView, TTranslate } from '../common/types.ts';

/** What the page draws, worked out from the data of a board. */
export class BoardView {
  /** Older first; lines of one moment keep their order. */
  static byTime(left: IFlowEvent, right: IFlowEvent): number {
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

  /** Whether an agent holds the flow or has a line in it. */
  static involves(opts: { view: IFlowView; name: string }): boolean {
    return (
      opts.view.holder === opts.name ||
      opts.view.evs.some((event) => {
        return event.actor === opts.name || event.to === opts.name;
      })
    );
  }

  /** The lines of a flow as drawn: no plumbing. */
  static linesOf(opts: { flow: IFoldedFlow }): IFlowEvent[] {
    return opts.flow.events.filter((event) => {
      return !event.plumbing;
    });
  }

  static eventsOf(opts: { data: IBoardData }): IFlowEvent[] {
    return opts.data.flows.flatMap((flow) => {
      return BoardView.linesOf({ flow });
    });
  }

  /** The flows the list draws; a flow with no line to show is left out. */
  static flowsOf(opts: { data: IBoardData }): IFlowView[] {
    const views: IFlowView[] = [];

    for (const flow of opts.data.flows) {
      const evs = BoardView.linesOf({ flow }).sort(BoardView.byTime);
      const last =
        evs.find((event) => {
          return event.id === flow.lastId;
        }) ?? evs.at(-1);

      if (last === undefined) {
        continue;
      }

      views.push({
        flow,
        holder: flow.holder,
        evs,
        last,
        lastAsk: evs.find((event) => {
          return event.id === flow.askId;
        }),
        noWork: !evs.some((event) => {
          return !event.plumbing && event.action !== 'flow';
        }),
      });
    }

    return views;
  }

  /** The agent rows: everyone the log or the agents record names, the roster first, then by name. Nothing is left out. */
  static rowsOf(opts: {
    data: IBoardData;
    flows: IFlowView[];
    events: IFlowEvent[];
    translate: TTranslate;
    now: number;
  }): IAgentRow[] {
    const { data, flows, events, translate } = opts;
    const docs = data.agents;

    // A session with no name of its own is no agent, whatever it did: its commits and messages make no card either.
    const isShown = (name: string): boolean => {
      return (
        name !== '' &&
        name !== data.owner &&
        !BoardUiConstants.NOT_AGENTS.has(name) &&
        EventActorNames.isNamed({ actor: name })
      );
    };

    const listed = data.roster ?? [];

    const rank = (name: string): number => {
      return listed.includes(name) ? listed.indexOf(name) : listed.length;
    };

    const names = new Set([
      ...Object.keys(docs).filter(isShown),
      ...events
        .filter((e) => {
          return !FlowSources.HOSTS.has(e.source) && isShown(e.actor);
        })
        .map((e) => {
          return e.actor;
        }),
    ]);

    return [...names]
      .map((name) => {
        const doc: IFlowAgent | undefined = docs[name];
        const lastLine = events
          .filter((event) => {
            return event.actor === name && !event.incoming;
          })
          .sort(BoardView.byTime)
          .at(-1);
        const youFlow = flows.find((view) => {
          return (
            view.flow.state === 'ask' &&
            (view.flow.said?.by ??
              view.evs.findLast((event) => {
                return event.actor !== data.owner;
              })?.actor) === name
          );
        });
        // Only the rules of the lines block an agent: a failed check on a flow nobody stated a state for.
        const blockedFlow = flows.find((v) => {
          return (
            v.flow.said === undefined &&
            v.flow.state === 'waiting' &&
            !v.flow.closed &&
            v.holder === name
          );
        });
        const runFlow = flows.find((v) => {
          return v.flow.state === 'doing' && v.holder === name;
        });
        // With no flow it holds, only a flow it wrote the newest line of within the active gap: never an old line's flow.
        const recentFlow =
          lastLine !== undefined &&
          opts.now - Date.parse(lastLine.ts) <= FlowFoldConstants.ACTIVE_GAP_MS
            ? flows.find((v) => {
                return v.flow.id === lastLine.flowId && v.evs.at(-1)?.actor === name;
              })
            : undefined;
        const lastAt =
          [doc?.checkedAt, lastLine?.ts]
            .filter((one) => {
              return one !== undefined;
            })
            .sort()
            .at(-1) ?? null;
        // Working needs a line within the active gap: after a quiet spell the agent is idle, whatever its record says.
        const quiet =
          lastAt === null || opts.now - Date.parse(lastAt) > FlowFoldConstants.ACTIVE_GAP_MS;
        const st = BoardView.stateOf({ doc, blockedFlow, youFlow, runFlow, quiet });
        const said = BoardView.saidOf({ st, doc, lastLine, youFlow, translate });

        return {
          n: name,
          lastAt,
          st,
          flow: (blockedFlow ?? youFlow ?? runFlow ?? recentFlow)?.flow.id ?? null,
          text: said,
        };
      })
      .sort((left, right) => {
        return rank(left.n) - rank(right.n) || left.n.localeCompare(right.n);
      });
  }

  private static stateOf(opts: {
    doc?: IFlowAgent;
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

  /** What a row says: the ask that waits, a newer note of the agent, its last line, or nothing yet. */
  private static saidOf(opts: {
    st: IAgentRow['st'];
    doc?: IFlowAgent;
    lastLine?: IFlowEvent;
    youFlow?: IFlowView;
    translate: TTranslate;
  }): string {
    const { st, doc, lastLine, youFlow, translate } = opts;

    const time = (iso?: string): number => {
      return iso ? Date.parse(iso) || 0 : 0;
    };

    let said: string;

    if (st === 'you' && youFlow?.lastAsk) {
      said = `${translate('chờ anh: ')}${BoardView.askOf({ view: youFlow })}`;
    } else if (doc?.current && (!lastLine || time(doc.checkedAt) > time(lastLine.ts))) {
      said = doc.current;
    } else if (lastLine) {
      said = lastLine.summary;
    } else {
      said = doc?.current === '' || doc === undefined ? translate('chưa có việc') : doc.current;
    }

    return st === 'idle' && !BoardUiConstants.IDLE_TEXT.test(said)
      ? `${translate('rảnh · ')}${said}`
      : said;
  }
}
