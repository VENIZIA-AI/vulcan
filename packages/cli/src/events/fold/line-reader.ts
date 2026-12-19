import {
  EventActorNames,
  EventConstants,
  EventTypes,
  EventSources,
  EventStatuses,
} from '../common/index.ts';
import type { IEvent } from '../common/index.ts';
import { FlowActions, FlowFoldConstants, FlowOutcomes } from './constants.ts';
import type { IFlowActivity, IFlowAgent, IFlowEvent } from './types.ts';

const PR_NUMBER = /^#?(\d+)$/;

/** A `pr` line with this ref says the pull request was merged: `--ref merged:12`. */
const MERGED_REF = /^merged:#?(\d+)$/;

const SHORT_SHA = 7;

const TO_PREFIX = 'to:';

const FROM_PREFIX = 'from:';

/** What one line of the event log says: the line the page draws for it, and what it tells of its agent. Pure, like `FlowFold`. */
export class FlowLineReader {
  /**
   * A `needs-owner` line the harness raised: the hook recorded the notification type (so a title such as "Claude
   * needs your permission" is still the harness). A line without the field is judged by its summary alone, the way
   * lines written before the field existed are: the name of a prompt, in any case.
   */
  private static isHarnessAsk(opts: { line: IEvent }): boolean {
    return (
      opts.line.type === EventTypes.NEEDS_OWNER &&
      (opts.line.notification !== undefined ||
        FlowFoldConstants.HARNESS_ASKS.has(opts.line.summary.trim().toLowerCase()))
    );
  }

  static eventOf(opts: { line: IEvent }): IFlowEvent | undefined {
    const { line } = opts;
    const base = {
      id: line.id,
      flowId: line.flowId ?? FlowFoldConstants.UNSORTED,
      ts: line.ts,
      actor: line.actor,
      summary: line.summary,
      source: line.source,
    };

    switch (line.type) {
      case EventTypes.COMMIT: {
        // The line says its commit: the short sha, then the subject the hook logged. A line from before the subject was
        // logged carries only the fixed word, so it reads as the short sha alone.
        const sha = EventConstants.COMMIT_SHA.exec(line.ref ?? '')?.[0]?.slice(0, SHORT_SHA);

        return {
          ...base,
          action: FlowActions.COMMIT,
          ...(sha === undefined
            ? {}
            : {
                summary:
                  line.summary === EventConstants.COMMIT_LABEL ? sha : `${sha} ${line.summary}`,
              }),
        };
      }

      case EventTypes.PR: {
        const merged = MERGED_REF.exec(line.ref ?? '')?.[1];

        if (merged !== undefined) {
          return {
            ...base,
            action: FlowActions.MERGE,
            status: FlowOutcomes.DONE,
            ref: { pr: Number(merged) },
          };
        }

        const number = PR_NUMBER.exec(line.ref ?? '')?.[1];

        return {
          ...base,
          action: FlowActions.PR,
          ...(number === undefined ? {} : { ref: { pr: Number(number) } }),
        };
      }

      case EventTypes.MSG_SENT:
      case EventTypes.MSG_RECEIVED: {
        const isIncoming = line.type === EventTypes.MSG_RECEIVED;
        // A received line has a sender, never a recipient: the page reads `to` as who the message went to.
        const to =
          !isIncoming && line.ref?.startsWith(TO_PREFIX)
            ? line.ref.slice(TO_PREFIX.length)
            : undefined;
        const from =
          isIncoming && line.ref?.startsWith(FROM_PREFIX)
            ? line.ref.slice(FROM_PREFIX.length)
            : undefined;

        return {
          ...base,
          action: FlowActions.MSG,
          ...(to === undefined ? {} : { to }),
          ...(isIncoming ? { incoming: true } : {}),
          ...(from === undefined || from === '' ? {} : { from }),
        };
      }

      case EventTypes.NEEDS_OWNER: {
        // The harness waiting for a prompt is not a person asking: it is shown only on request and never makes a flow wait.
        return FlowLineReader.isHarnessAsk({ line })
          ? { ...base, action: FlowActions.NOTE, plumbing: true }
          : { ...base, action: FlowActions.NOTE, needsOwner: true };
      }

      // The work order is not a line of any flow: `FlowFold.fromLog` takes it apart.
      case EventTypes.QUEUE: {
        return undefined;
      }

      case EventTypes.FLOW: {
        return {
          ...base,
          action: FlowActions.FLOW,
          isTitle: true,
          ...(line.why === undefined ? {} : { why: line.why }),
          ...(line.context === undefined ? {} : { context: line.context }),
          ...(line.next === undefined ? {} : { next: line.next }),
          ...(line.steps === undefined ? {} : { steps: line.steps }),
          ...(line.checks === undefined ? {} : { checks: line.checks }),
          ...(line.apps === undefined ? {} : { apps: line.apps }),
          ...(line.due === undefined ? {} : { due: line.due }),
          ...(line.order === undefined ? {} : { order: line.order }),
          // A line with no flow id is grouped under a name a flow may have: what it states is of no flow.
          ...(line.said === undefined || line.flowId === undefined ? {} : { said: line.said }),
          ...(line.ref === undefined ? {} : { tracker: line.ref }),
        };
      }

      case EventTypes.DEPLOY: {
        return { ...base, action: FlowActions.RELEASE };
      }

      case EventTypes.USAGE: {
        // The tokens are summed by `FlowTokens` and not drawn as lines of a flow; a line with no flow keeps the group of
        // such lines on the page, so the tokens that belong to no flow have a place to be shown.
        return line.flowId === undefined
          ? { ...base, action: FlowActions.AGENT, plumbing: true }
          : undefined;
      }

      case EventTypes.SESSION_START:
      case EventTypes.SESSION_STOP:
      case EventTypes.SUBAGENT_START:
      case EventTypes.SUBAGENT_STOP: {
        return { ...base, action: FlowActions.AGENT, plumbing: true };
      }

      case EventTypes.DECISION: {
        return {
          ...base,
          action: FlowActions.DECISION,
          ...(line.status === EventStatuses.PARK ? { status: FlowOutcomes.PARKED } : {}),
          ...(line.status === EventStatuses.REJECT ? { status: FlowOutcomes.DROPPED } : {}),
          ...(line.status === undefined ? {} : { choice: line.status }),
        };
      }

      default: {
        return undefined;
      }
    }
  }

  /** When the agent's current stretch in `state` began: kept while it stays in the state and the lines come within the active gap. */
  private static sinceOf(opts: {
    known: IFlowAgent | undefined;
    state: IFlowAgent['state'] | undefined;
    ts: string;
  }): string {
    const { known } = opts;

    if (
      known === undefined ||
      known.state !== opts.state ||
      Date.parse(opts.ts) - Date.parse(known.checkedAt) > FlowFoldConstants.ACTIVE_GAP_MS
    ) {
      return opts.ts;
    }

    return known.since;
  }

  static moveAgent(opts: { agents: Record<string, IFlowAgent>; line: IEvent }): void {
    const { agents, line } = opts;
    const known = agents[line.actor];

    // A session with no name of its own is no agent: its lines stay in their flows, and it has no card.
    // The harness waiting for a prompt is not something the agent did.
    // Nor is the order a move writes work the agent card should tell.
    if (
      !EventActorNames.isNamed({ actor: line.actor }) ||
      FlowLineReader.isHarnessAsk({ line }) ||
      line.type === EventTypes.QUEUE ||
      line.type === EventTypes.ALIAS
    ) {
      return;
    }

    // A message got, a usage line and a subagent stop show the session is busy; they do not say what it works on.
    if (
      line.type === EventTypes.SUBAGENT_START ||
      line.type === EventTypes.SUBAGENT_STOP ||
      line.type === EventTypes.MSG_RECEIVED ||
      line.type === EventTypes.USAGE ||
      line.type === EventTypes.RULES_SHOWN ||
      line.type === EventTypes.RULES_READ
    ) {
      const state = 'working';

      agents[line.actor] = {
        name: line.actor,
        state,
        current: known?.current ?? '',
        since: FlowLineReader.sinceOf({ known, state, ts: line.ts }),
        checkedAt: line.ts,
        ...(known?.model === undefined ? {} : { model: known.model }),
        ...(known?.harness === undefined ? {} : { harness: known.harness }),
        latest: FlowLineReader.activityOf({ line }),
      };

      return;
    }

    if (
      line.type === EventTypes.SESSION_START ||
      line.type === EventTypes.SESSION_STOP ||
      line.type === EventTypes.TOOL_TICK
    ) {
      const state = line.type === EventTypes.SESSION_STOP ? 'idle' : 'working';

      // The model is what the session start said, and the harness is the hook that wrote it; both stay until a start says another.
      const isHook = line.source === EventSources.CLAUDE_HOOK;
      const model =
        line.type === EventTypes.SESSION_START ? (line.model ?? known?.model) : known?.model;
      const harness = isHook ? FlowFoldConstants.HARNESS_CLAUDE : known?.harness;

      agents[line.actor] = {
        name: line.actor,
        state,
        current: known?.current ?? '',
        since: FlowLineReader.sinceOf({ known, state, ts: line.ts }),
        checkedAt: line.ts,
        ...(model === undefined ? {} : { model }),
        ...(harness === undefined ? {} : { harness }),
        ...(line.type === EventTypes.SESSION_START
          ? { latest: FlowLineReader.activityOf({ line }) }
          : known?.latest === undefined
            ? {}
            : { latest: known.latest }),
      };

      return;
    }

    // A line of work after a stop means the agent is at it again.
    const wakes = known?.state === 'idle';

    agents[line.actor] = {
      name: line.actor,
      state: wakes ? 'working' : (known?.state ?? 'working'),
      current: line.summary,
      since: FlowLineReader.sinceOf({
        known,
        state: wakes ? 'working' : known?.state,
        ts: line.ts,
      }),
      checkedAt: line.ts,
      ...(known?.model === undefined ? {} : { model: known.model }),
      ...(known?.harness === undefined ? {} : { harness: known.harness }),
      latest: FlowLineReader.activityOf({ line }),
    };
  }

  private static activityOf(opts: { line: IEvent }): IFlowActivity {
    const { line } = opts;
    const prefix = line.type === EventTypes.MSG_RECEIVED ? FROM_PREFIX : TO_PREFIX;
    const peer =
      (line.type === EventTypes.MSG_SENT || line.type === EventTypes.MSG_RECEIVED) &&
      line.ref?.startsWith(prefix)
        ? line.ref.slice(prefix.length)
        : undefined;

    return {
      id: line.id,
      type: line.type,
      ts: line.ts,
      summary: line.summary,
      ...(line.flowId === undefined ? {} : { flowId: line.flowId }),
      ...(peer === undefined || peer === '' ? {} : { peer }),
    };
  }
}
