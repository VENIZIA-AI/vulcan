import { realpathSync } from 'node:fs';
import { EnvVariables } from '../common/env-variables.ts';
import { Fallback } from '../common/fallback.ts';
import { GitAnswer } from '../common/git-answer.ts';
import { EventActor } from './actor.ts';
import { EventConstants, EventSources, EventTypes } from './common/index.ts';
import type { IEvent } from './common/index.ts';
import { FlowState } from './flow-state.ts';
import { EventFlow } from './flow.ts';
import { EventLog } from './log.ts';
import { EventSettings } from './settings.ts';
import { EventStore } from './store.ts';
import { VulzLogger } from './vulz-logger.ts';

interface IPostCommitOptions {
  root: string;
  /** The top level of the repository that committed, as the hook read it. */
  top: string;
  /** The commit and the branch as the hook read them, before it started this command: `HEAD` may have moved since. */
  sha: string;
  branch: string;
  env: Record<string, string | undefined>;
  now?: number;
}

/** The commit line the git `post-commit` hook writes for a commit made in a developer's own shell. */
export class PostCommitEvent {
  /**
   * Logs the commit `sha` and returns the line, or `undefined` when it logs nothing: the event log is off (`board.events.log`),
   * the commit is not in this project's repository (the top level of the repository the project's folder is in is not `top`),
   * it was made in a Claude Code session (the Claude Code hook logs it), its sha is already logged, or no flow is found. The
   * flow is the one the branch names, else the only one stated `doing`; a flow that is done or dropped takes no commit.
   * Which commits count (a commit, the first, the one that concludes a merge) the hook decides before it starts this command.
   * Never throws: a commit does not wait for it.
   */
  static run(opts: IPostCommitOptions): IEvent | undefined {
    return Fallback.of({
      read: () => {
        return PostCommitEvent.log(opts);
      },
      orElse: undefined,
    });
  }

  private static log(opts: IPostCommitOptions): IEvent | undefined {
    const { root, sha } = opts;
    const own = GitAnswer.trimmed({ root, args: ['rev-parse', '--show-toplevel'] });
    const settings = EventSettings.read({ root });

    if (
      !settings.log ||
      (opts.env[EnvVariables.CLAUDECODE] ?? '') !== '' ||
      own === undefined ||
      !EventConstants.COMMIT_SHA.test(sha) ||
      realpathSync(own) !== realpathSync(opts.top)
    ) {
      return undefined;
    }

    const key = EventSettings.keyOf({ root });
    const known = EventStore.readAll({
      root,
      since: (opts.now ?? Date.now()) - EventConstants.MIRROR_DAYS * EventConstants.DAY_MS,
    }).events;
    const doing = FlowState.doingOf({ events: known, key });
    const flowId =
      EventFlow.fromBranchName({ branch: opts.branch }) ??
      (doing.length === 1 ? doing[0] : undefined);

    if (
      flowId === undefined ||
      FlowState.isClosed({ events: known, flowId, key }) ||
      known.some((entry) => {
        return entry.type === EventTypes.COMMIT && entry.ref === sha;
      })
    ) {
      return undefined;
    }

    const event = EventLog.build({
      type: EventTypes.COMMIT,
      summary: EventFlow.subjectOf({ cwd: opts.top, sha }) ?? EventConstants.COMMIT_LABEL,
      actor: EventActor.resolve({ sessionId: '', env: opts.env }),
      source: EventSources.GIT_HOOK,
      flowId,
      ref: sha,
      ...(opts.now === undefined ? {} : { now: opts.now }),
    });

    const [written] = VulzLogger.commit({
      root,
      source: EventSources.GIT_HOOK,
      events: [event],
    });

    return written;
  }
}
