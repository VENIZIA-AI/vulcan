import { BoardConstants, FlowFoldConstants, FlowSources } from '@venizia/vulcan/board/shared';
import type { IBoardData } from '@venizia/vulcan/board/shared';
import type { TBoardViewEvent } from '../common/types.ts';
import { BoardUrl } from '../app/url.ts';
import { BoardView } from './view.ts';

export interface IOpenPr {
  repo?: string;
  source?: string;
  n: number;
  flow: string;
  ci: string | null;
  link: string | null;
}

/** What the card of one agent says beyond its row: its last lines, its open pull requests, the messages nobody answered. */
export class BoardAgentInfo {
  /** Who sent a message line and who got it: a sent line is the actor's to `to`; a received one is the actor's from `from`. */
  static endsOf(opts: { data: IBoardData; message: TBoardViewEvent }): {
    sender?: string;
    receiver?: string;
  } {
    const { message } = opts;

    return message.incoming
      ? {
          sender: message.from,
          receiver: message.actor,
        }
      : { sender: message.actor, receiver: message.to };
  }

  /** The label of a pull request: `owner/name#7` on GitHub, `group/project!7` on GitLab. */
  static labelOf(opts: { pr: Pick<IOpenPr, 'repo' | 'n' | 'source'> }): string {
    const { pr } = opts;

    return `${pr.repo ?? ''}${pr.source === FlowSources.GITLAB ? '!' : '#'}${pr.n}`;
  }

  /** The pull request a link or a repo and number name; only an `http(s)://` link, or on GitHub one made from `owner/name` and the number. */
  static prHref(opts: { pr: IOpenPr }): string | undefined {
    const { pr } = opts;

    if (BoardUrl.safe({ value: pr.link ?? undefined })) {
      return pr.link ?? undefined;
    }

    return BoardAgentInfo.isGithub({ pr })
      ? `https://github.com/${pr.repo}/pull/${pr.n}`
      : undefined;
  }

  /** The `gh` command that merges a GitHub pull request; none for another host, or a repo or number of another shape. */
  static mergeOf(opts: { pr: Pick<IOpenPr, 'repo' | 'n' | 'source'> }): string | undefined {
    const { pr } = opts;

    return BoardAgentInfo.isGithub({ pr })
      ? `gh pr merge ${pr.n} --repo ${pr.repo} --squash`
      : undefined;
  }

  private static isGithub(opts: { pr: Pick<IOpenPr, 'repo' | 'n' | 'source'> }): boolean {
    const { pr } = opts;

    return (
      pr.source !== FlowSources.GITLAB &&
      Number.isSafeInteger(pr.n) &&
      pr.n > 0 &&
      BoardConstants.GITHUB_REPO.test(pr.repo ?? '')
    );
  }

  /** The pull requests the lines speak of, each with who opened it, whether it merged or closed, and the state of its newest check. */
  static prsOf(opts: { events: TBoardViewEvent[] }): (IOpenPr & {
    by?: string;
    merged: boolean;
    closed: boolean;
  })[] {
    const { events } = opts;
    const prs: (IOpenPr & { by?: string; merged: boolean; closed: boolean })[] = [];

    for (const event of events) {
      if (!event.ref?.pr) {
        continue;
      }

      // A line without a repository belongs to the one pull request of that number in its flow; a named line takes the pull request of its repository, else one that has no repository yet.
      const { repo, pr: number } = event.ref;
      const sameNumber = prs.filter((known) => known.n === number && known.flow === event.flowId);
      const found =
        repo === undefined
          ? sameNumber.length === 1
            ? sameNumber[0]
            : sameNumber.find((known) => known.repo === undefined)
          : (sameNumber.find((known) => known.repo === repo) ??
            sameNumber.find((known) => known.repo === undefined));
      let pr = found;

      if (pr === undefined) {
        pr = {
          repo,
          source: event.source,
          n: number,
          flow: event.flowId,
          ci: null,
          link: null,
          merged: false,
          closed: false,
        };
        prs.push(pr);
      }

      pr.repo ??= repo;
      pr.by ??= event.action === 'pr' ? event.actor : undefined;
      pr.merged ||= event.action === 'merge';
      pr.closed ||= event.status === 'closed';
      pr.ci = event.action === 'ci' ? (event.status ?? null) : pr.ci;
      pr.link =
        event.link && /^https?:\/\/.+\/(?:pull|-\/merge_requests)\//.test(event.link)
          ? event.link
          : pr.link;
    }

    return prs;
  }

  static of(opts: { data: IBoardData; events: TBoardViewEvent[]; name: string }): {
    mine: TBoardViewEvent[];
    open: IOpenPr[];
    pending: TBoardViewEvent[];
  } {
    const { data, events, name } = opts;
    const holders = new Map(data.flows.map((flow) => [flow.id, flow.holder]));
    const messages = events
      .filter((event) => event.action === 'msg')
      .filter((event) => {
        const { sender, receiver } = BoardAgentInfo.endsOf({ data, message: event });

        return sender === name || receiver === name;
      })
      .sort(BoardView.byTime);

    return {
      mine: events.filter((event) => event.actor === name).sort(BoardView.byTime),
      // Its own are those it opened and those of the flows it holds: a code host names a person's login, never the agent.
      open: BoardAgentInfo.prsOf({ events }).filter(
        (pr) =>
          !pr.merged &&
          !pr.closed &&
          (pr.by === name ||
            (pr.flow !== FlowFoldConstants.UNSORTED && holders.get(pr.flow) === name)),
      ),
      // The messages to this agent that came after the last one it sent: it has not answered them yet.
      pending: BoardAgentInfo.pendingOf({ data, messages, name }),
    };
  }

  /** The messages to `name` newer than the last one it sent, each message once (sender, receiver, words and minute). */
  private static pendingOf(opts: {
    data: IBoardData;
    messages: TBoardViewEvent[];
    name: string;
  }): TBoardViewEvent[] {
    const { data, messages, name } = opts;
    const ends = (message: TBoardViewEvent) => BoardAgentInfo.endsOf({ data, message });
    const lastSent = messages.filter((message) => ends(message).sender === name).at(-1)?.ts ?? '';
    const seen = new Set<string>();

    return messages.filter((message) => {
      const { sender, receiver } = ends(message);
      const key = `${sender}|${receiver}|${message.summary}|${message.ts.slice(0, 16)}`;

      if (receiver !== name || message.ts <= lastSent || seen.has(key)) {
        return false;
      }

      seen.add(key);

      return true;
    });
  }
}
