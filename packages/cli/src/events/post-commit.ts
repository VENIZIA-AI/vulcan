import { realpathSync } from 'node:fs';
import { EventConstants, EventSources, EventTypes } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { EventActor } from './actor.ts';
import { EventFlow } from './flow.ts';
import { FlowState } from './flow-state.ts';
import { EventLog } from './log.ts';
import { EventSettings } from './settings.ts';
import { Fallback } from '../common/fallback.ts';
import { GitAnswer } from '../common/git-answer.ts';

/** What the reflog says of a commit that adds new work: a plain commit, the first one, or the one that concludes a merge. */
const NEW_COMMIT = /^commit(?: \((?:initial|merge)\))?:/;
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The commit line the git `post-commit` hook writes for a commit made in a developer's own shell. */
export class PostCommitEvent {
  /**
   * Logs the commit `HEAD` points to, and returns the line, or `undefined` when it logs nothing: the commit is not in this
   * project's repository (`top` is the top level of the repository that committed), is an amend, a rebase, a cherry-pick or a revert,
   * its sha is already logged, or no flow is found. The flow is the one the branch names, else the only one stated `doing`;
   * a flow that is over takes no commit. Never throws: a commit does not wait for it.
   */
  static run(opts: {
    root: string;
    top: string;
    sha: string;
    branch: string;
    env: Record<string, string | undefined>;
    now?: number;
  }): IEvent | undefined {
    return Fallback.of({
      read: () => PostCommitEvent.log(opts),
      orElse: undefined,
    });
  }

  private static log(opts: {
    root: string;
    top: string;
    sha: string;
    branch: string;
    env: Record<string, string | undefined>;
    now?: number;
  }): IEvent | undefined {
    const { root } = opts;
    const own = GitAnswer.trimmed({ root, args: ['rev-parse', '--show-toplevel'] });
    // The reflog line of this very commit: the command runs after the hook returned, and `HEAD` may have moved since.
    // A later `checkout` of the same commit has a line of its own, so a line of the commit that counts is looked for.
    const actions = GitAnswer.trimmed({
      root,
      args: ['reflog', 'show', 'HEAD', '--format=%H %gs', '-n', '50'],
    })
      ?.split('\n')
      .filter((line) => line.startsWith(`${opts.sha} `))
      .map((line) => line.slice(opts.sha.length + 1));

    if (
      own === undefined ||
      actions === undefined ||
      realpathSync(own) !== realpathSync(opts.top) ||
      !COMMIT_SHA.test(opts.sha) ||
      !actions.some((action) => NEW_COMMIT.test(action))
    ) {
      return undefined;
    }

    const { sha } = opts;

    const settings = EventSettings.read({ root });
    const dir = EventSettings.dirOf({ root, settings });
    const key = EventSettings.keyOf({ root });
    const known = EventLog.read({
      dir,
      since: (opts.now ?? Date.now()) - EventConstants.MIRROR_DAYS * EventConstants.DAY_MS,
    }).events;
    const doing = FlowState.doingOf({ events: known, key });
    const flowId =
      EventFlow.fromBranchName({ branch: opts.branch }) ??
      (doing.length === 1 ? doing[0] : undefined);

    if (
      flowId === undefined ||
      FlowState.isOver({ events: known, flowId, key }) ||
      known.some((entry) => entry.type === EventTypes.COMMIT && entry.ref === sha)
    ) {
      return undefined;
    }

    const event = EventLog.build({
      type: EventTypes.COMMIT,
      summary: EventConstants.COMMIT_LABEL,
      actor: EventActor.resolve({ sessionId: '', env: opts.env }),
      source: EventSources.GIT_HOOK,
      flowId,
      ref: sha,
      ...(opts.now === undefined ? {} : { now: opts.now }),
    });

    EventLog.append({ dir, event });

    return event;
  }
}
