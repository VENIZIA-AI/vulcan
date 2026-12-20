import type { ReactNode } from 'react';

import { FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IFlowEvent } from '@venizia/vulcan/board/shared';
import { ListBase, useListContext } from 'ra-core';
import { BOARD_LIST, BoardResources } from '../app/data.provider.ts';
import { BoardTables } from '../common/constants.ts';
import { useUi } from '../i18n/context.ts';
import type { INeedRow } from '../state/lists.ts';
import { BoardTime } from '../state/time.ts';
import { BoardWork } from '../state/work.ts';

/** A list of the snapshot, read through ra-core with the agent and the search as its filter. */
const Listed = (props: {
  resource: string;
  agent: string | null;
  search: string;
  children: ReactNode;
}) => {
  const { now } = useUi();

  return (
    <ListBase
      resource={props.resource}
      filter={{ agent: props.agent, search: props.search, now }}
      {...BOARD_LIST}
    >
      {props.children}
    </ListBase>
  );
};

/** How a line of the list looks and is read, by its kind: a request, or one of the risks. */
const KIND: Record<string, { cls: string; mark: string; word: string }> = {
  ask: { cls: 'ask', mark: '◐', word: 'nd.ask' },
  merge: { cls: 'merge', mark: '↗', word: 'nd.merge' },
  red: { cls: 'risk red', mark: '✕', word: 'nd.redCi' },
  blocked: { cls: 'risk blocked', mark: '◌', word: 'nd.blocked' },
  stale: { cls: 'risk stale', mark: '…', word: 'nd.stale' },
};

/** What waits on the owner, one line each: a question opens its flow, a green pull request copies its merge command. */
const Needs = (props: {
  total: number;
  filtered: boolean;
  onOpen: (id: string) => void;
  onCopy: (text: string) => void;
}) => {
  const { t, now } = useUi();
  const needs: INeedRow[] = useListContext<INeedRow>().data ?? [];
  const count = needs.length === props.total ? '' : `/${props.total}`;
  const reds = needs.filter((need) => {
    return need.risk === 'red';
  }).length;

  return (
    <section className="strip fr" id="strip" aria-labelledby="stripTitle">
      <h2 className="ft" id="stripTitle">
        {t('nd.title')} <b>{`${needs.length}${count}`}</b>
        {reds === 0 ? null : <b className="bad">{` · ${reds} ${t('nd.red')}`}</b>}
      </h2>
      {needs.length === 0 ? (
        <p className="none">{t(props.filtered ? 'nd.noneFiltered' : 'Không có gì chờ anh.')}</p>
      ) : (
        <ul className="sgrid">
          {needs.map((need) => {
            const merge = need.pr?.merge;
            const answer =
              need.pr === undefined && need.risk === undefined
                ? BoardWork.answerCommandOf({ id: need.flow })
                : undefined;

            return (
              <li
                key={need.id}
                className={`sc ${KIND[need.risk ?? (need.pr === undefined ? 'ask' : 'merge')].cls}`}
                data-flow={need.flow}
              >
                <span className="k" aria-hidden="true">
                  {KIND[need.risk ?? (need.pr === undefined ? 'ask' : 'merge')].mark}
                </span>
                <button
                  type="button"
                  className="t"
                  onClick={() => {
                    return props.onOpen(need.flow);
                  }}
                >
                  <span className="sr">
                    {t(KIND[need.risk ?? (need.pr === undefined ? 'ask' : 'merge')].word)}:{' '}
                  </span>
                  {need.pr === undefined || need.risk !== undefined
                    ? need.text
                    : `${t('nd.mergeWord')} ${need.text}`}
                  <i translate="no">
                    {`${need.agent} · ${need.flow} · ${BoardTime.ago({ iso: need.since, now, translate: t })}`}
                  </i>
                </button>
                {answer === undefined ? null : (
                  <span className="a">
                    <button
                      type="button"
                      className="bt"
                      title={answer}
                      aria-label={`${t('dt.copy')}: ${answer}`}
                      onClick={() => {
                        return props.onCopy(answer);
                      }}
                    >
                      {t('nd.copyAnswer')}
                    </button>
                  </span>
                )}
                {merge === undefined ? null : (
                  <span className="a">
                    <button
                      type="button"
                      className="bt"
                      title={merge}
                      aria-label={`${t('dt.copy')}: ${merge}`}
                      onClick={() => {
                        return props.onCopy(merge);
                      }}
                    >
                      {t('nd.copyMerge')}
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export const NeedsStrip = (props: {
  agent: string | null;
  search: string;
  total: number;
  onOpen: (id: string) => void;
  onCopy: (text: string) => void;
}) => {
  return (
    <Listed resource={BoardResources.NEEDS} agent={props.agent} search={props.search}>
      <Needs
        total={props.total}
        filtered={props.agent !== null || props.search !== ''}
        onOpen={props.onOpen}
        onCopy={props.onCopy}
      />
    </Listed>
  );
};

const Lines = (props: { onOpen: (id: string) => void }) => {
  const { t } = useUi();
  const events: IFlowEvent[] = useListContext<IFlowEvent>().data ?? [];

  return (
    <section className="tick fr" id="tick" aria-labelledby="tickTitle">
      <h2 className="ft" id="tickTitle">
        {t('tl.title')}
      </h2>
      {events.length === 0 ? (
        <p className="empty">{t('Trống.')}</p>
      ) : (
        <ul className="tl">
          {events.map((event) => {
            const word = BoardTables.KIND_TEXT[event.action];
            const flow = [undefined, '', FlowFoldConstants.UNSORTED].includes(event.flowId)
              ? undefined
              : event.flowId;

            return (
              <li key={event.id}>
                <button
                  type="button"
                  disabled={flow === undefined}
                  onClick={() => {
                    return flow === undefined ? undefined : props.onOpen(flow);
                  }}
                >
                  <time dateTime={event.ts}>{BoardTime.clock({ iso: event.ts })}</time>
                  <span className={`k k-${event.action}`}>{word ? t(word) : event.action}</span>
                  <span className="x">
                    <b translate="no">
                      {event.actor}
                      {event.to ? ` → ${event.to}` : ''}
                    </b>{' '}
                    <i>{event.summary}</i>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

/** The newest lines of note, newest first; a line of a flow opens it. */
export const Ticker = (props: {
  agent: string | null;
  search: string;
  onOpen: (id: string) => void;
}) => {
  return (
    <Listed resource={BoardResources.LINES} agent={props.agent} search={props.search}>
      <Lines onOpen={props.onOpen} />
    </Listed>
  );
};
