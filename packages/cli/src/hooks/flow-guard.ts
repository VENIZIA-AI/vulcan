import { ProjectLayout } from '../common/constants.ts';
import { Fallback } from '../common/fallback.ts';
import { EventActor } from '../events/actor.ts';
import { EventConstants, FlowStateRules, GitActivities } from '../events/common/index.ts';
import type { IEvent, TIsOver } from '../events/common/index.ts';
import { FlowSteps } from '../events/flow-steps.ts';
import { EventFlow } from '../events/flow.ts';
import { EventSettings } from '../events/settings.ts';
import { EventStore } from '../events/store.ts';
import { GuardDecisions } from './common/index.ts';
import type { IGitHit } from './common/index.ts';
import { GitActivity } from './git-activity.ts';

/**
 * V-P02-002, held by the git guard: in a project that logs events, `git commit`, `gh pr create` and `glab mr create` are
 * refused when no flow can be found for the work, and the reason says how to name or make one. A flow is found when the
 * branch names it (`feature/VULZ-ACME-12-...`), when the command carries `Flow: <id>` (in `-m` or a heredoc message or
 * a body given inline; the contents of `-F` or `--body-file` are not read), or when this session (its id, never its
 * name) last opened or updated one in the last three days that is not over; a hook with no session id goes by the actor
 * name instead. Not asked about: a commit that goes to another repository (judged by the repository it works in, `GitActivity.isJudged`),
 * a pull request line that names another repository (`gh -R`, `--repo`) or follows a `cd` (the branch and the
 * rule here are not that repository's), a commit `--amend` (it adds no new work), a commit that concludes a merge
 * (`MERGE_HEAD`), and a session whose name is not known (no session id and no `VULCAN_ACTOR`: every such agent would
 * share one identity). It fails open: a log, a manifest or a clock that cannot be read is no refusal, and with
 * `events.log` off, or no `project.key` to make a flow with, the rule does not exist.
 */
export class FlowGuard {
  static inspect(opts: {
    root: string;
    command: string;
    cwd: string | undefined;
    sessionId?: string;
    env: Record<string, string | undefined>;
    isOver: TIsOver;
    now?: number;
  }): IGitHit[] {
    // A log that cannot be read is no hit, never a deny: V-P02-002 must not block git on a broken log.
    return Fallback.of({
      read: () => {
        const settings = EventSettings.read({ root: opts.root });

        if (!settings.log) {
          return [];
        }

        const detail = GitActivity.describe({
          command: opts.command,
          where: { cwd: opts.cwd ?? opts.root, env: opts.env },
        });

        if (
          detail === undefined ||
          (detail.activity !== GitActivities.COMMIT && detail.activity !== GitActivities.PR_OPEN) ||
          detail.isAmend ||
          EventConstants.FLOW_LINE.test(opts.command)
        ) {
          return [];
        }

        // A commit is judged by the folder it works in; a pull request by the repository its line names.
        if (
          detail.activity === GitActivities.COMMIT
            ? !GitActivity.isJudged({ detail, root: opts.root })
            : detail.isElsewhere === true
        ) {
          return [];
        }

        // A project that logs events but has no `project.key` cannot make a flow (`vulcan flow add` refuses): the
        // rule would ask for what cannot be done, so it does not exist until the key is set. Read only for a commit or a pull request.
        const key = EventSettings.keyOf({ root: opts.root });
        const cwd = opts.cwd ?? opts.root;
        const actor = EventActor.resolve({ sessionId: opts.sessionId, env: opts.env });

        if (
          key === undefined ||
          actor === EventConstants.UNKNOWN_ACTOR ||
          EventFlow.isMerging({ cwd })
        ) {
          return [];
        }

        const known = EventStore.readAll({
          root: opts.root,
          since: (opts.now ?? Date.now()) - EventConstants.MIRROR_DAYS * EventConstants.DAY_MS,
        }).events;

        const isOver = (flowId: string): boolean => {
          return opts.isOver({ events: known, flowId, key });
        };

        const hasSession = opts.sessionId !== undefined && opts.sessionId !== '';
        const found =
          FlowSteps.flowOf({ events: known, cwd, session: opts.sessionId, isOver }) ??
          (hasSession ? undefined : FlowSteps.lastOpenedByActor({ events: known, actor, isOver }));

        if (found !== undefined) {
          return [];
        }

        const looked = hasSession ? 'this session has' : `the actor name '${actor}' has`;
        // Only for the message: the flow this session last wrote, whatever its state.
        const own = FlowGuard.lastFlowOf({ events: known, sessionId: opts.sessionId, key });

        return [
          {
            decision: GuardDecisions.DENY,
            rule: 'V-P02-002',
            message: `${detail.activity === GitActivities.COMMIT ? 'a commit' : 'a pull request'} with no flow: the branch does not name one and ${looked} no open flow in doing or ask, so the board cannot place the work`,
            fix: `if this work already has a flow, name the branch with its id (for example feature/<id>-<topic>), or, if you really go on with it, state it first (not just to get a commit through): ${ProjectLayout.VULCAN_COMMAND} flow set ${own ?? '<id>'} doing; otherwise make one first with: ${ProjectLayout.VULCAN_COMMAND} flow add --title '<what this work is>' (it prints the id), then name the branch with that id`,
          },
        ];
      },
      orElse: [],
    });
  }

  /** The id for the refusal's command: the session's newest flow, unless it states it is over; never one by name. */
  private static lastFlowOf(opts: {
    events: IEvent[];
    sessionId: string | undefined;
    key: string;
  }): string | undefined {
    const { events, key } = opts;
    const found = FlowSteps.lastOpenedBy({
      events,
      session: opts.sessionId,
      isOver: () => {
        return false;
      },
    });

    // The id goes into a command the agent may run: only a well-formed flow id is ever named.
    if (found === undefined || !EventConstants.FLOW_EXACT.test(found)) {
      return undefined;
    }

    const said = FlowSteps.lastLine({ events, flowId: found, key })?.said;

    return said !== undefined && FlowStateRules.OF[said.state].isClosed ? undefined : found;
  }
}
