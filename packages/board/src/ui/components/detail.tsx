import { useState } from 'react';

import type { IBoardData } from '@venizia/vulcan/board/shared';
import { BoardURL } from '../app/url.ts';
import { BoardTables } from '../common/constants.ts';
import type { IFlowView, TAgentStatus } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import { BoardAgentInfo } from '../state/agent-info.ts';
import { BoardCards } from '../state/cards.ts';
import { BoardFlowChanges } from '../state/flow-changes.ts';
import { BoardTime } from '../state/time.ts';
import { BoardWork } from '../state/work.ts';
import { BoardFace, Mascot } from './face.tsx';
import { Block, Checklist, EventLine, KeyValue, Milestones, Tokens } from './flow-parts.tsx';
import { CI_WORDS } from './work.tsx';

/** The due day and how far off it is, as a person counts days; inside two days, or past, it is an alert. */
const Due = (props: { due: string | undefined }) => {
  const { t, now } = useUi();

  if (props.due === undefined) {
    return <span className="dim">{t('it.noDue')}</span>;
  }

  const left = BoardCards.daysLeft({ due: props.due, now });
  let word = `${left} ${t(left === 1 ? 'it.dayLeft' : 'it.daysLeft')}`;

  if (left < 0) {
    word = `${t('it.overdue')} ${-left}`;
  } else if (left === 0) {
    word = t('dt.today');
  }

  return <span className={left <= 2 ? 'bad' : 'dim'}>{`${props.due} · ${word}`}</span>;
};

/** One flow in full: what it is, how far along, what waits, its pull requests, tokens, milestones and every line. */
const FlowBody = (props: {
  view: IFlowView;
  data: IBoardData;
  holderState: TAgentStatus;
  onCopy: (text: string) => void;
}) => {
  const { t, now } = useUi();
  const { view, data } = props;
  const { flow } = view;
  const card = BoardCards.itemOf({ view });
  const [everything, setEverything] = useState(false);
  const doc = data.agents[view.holder];
  const step = BoardWork.stepOf({ flow });
  const stale = BoardWork.isStale({ flow, now });
  const updated = BoardWork.updatedAt({ view });
  const prs = BoardAgentInfo.prsOf({ events: view.evs }).filter((pr) => {
    return !pr.closed;
  });
  const all = BoardFlowChanges.linesOf({ events: flow.events, translate: t })
    .filter((event) => {
      return !event.plumbing;
    })
    .sort((left, right) => {
      return right.ts.localeCompare(left.ts);
    });
  const commands = BoardWork.setCommandsOf({ id: flow.id });
  const answer = BoardWork.answerCommandOf({ id: flow.id });
  const who = [doc?.harness, doc?.model, data.roles?.[view.holder]].filter(Boolean).join(' · ');

  return (
    <div className="pin" id="dBody">
      <h2 id="detailTitle">{flow.title}</h2>
      <div className="who">
        <span className="face">
          <Mascot
            state={props.holderState}
            name={view.holder}
            shape={BoardFace.shapeOf({ name: view.holder, shapes: data.shapes })}
          />
        </span>
        <div>
          <b translate="no">{view.holder}</b>
          {who ? <span>{who}</span> : null}
        </div>
      </div>
      <Block title={t('dt.overview')} className="d-meta">
        <KeyValue name={t('col.code')}>
          {flow.id}
          {flow.tracker ? ` · ${flow.tracker}` : ''}
        </KeyValue>
        <KeyValue name={t('col.state')}>
          <span className="d-state">
            <b className={`s-${flow.state}`}>{t(BoardTables.STATE_TEXT[flow.state])}</b>
            {' · '}
            <small>{BoardWork.saidNote({ flow, now, t })}</small>
            {step === undefined ? null : <span className="dim">{step.text}</span>}
          </span>
        </KeyValue>
        <KeyValue name={t('it.holder')}>
          <b>{view.holder}</b>
        </KeyValue>
        <KeyValue name={t('it.people')}>
          <span className="dim">{card.people.join(' · ')}</span>
        </KeyValue>
        <KeyValue name={t('fl.due')}>
          <Due due={flow.due} />
        </KeyValue>
        <KeyValue name={t('it.started')}>{BoardTime.clock({ iso: view.evs[0].ts })}</KeyValue>
        <KeyValue name={t('dt.latest')}>{BoardTime.clock({ iso: view.last.ts })}</KeyValue>
        <KeyValue name={t('col.updated')}>
          {BoardTime.ago({ iso: updated, now, translate: t })}
          {stale ? <b className="stale">{` ! ${t('it.stale')}`}</b> : null}
        </KeyValue>
        <KeyValue name={t('it.updates')}>{card.updates}</KeyValue>
      </Block>
      {flow.context || flow.why || flow.next || flow.apps ? (
        <Block title={t('dt.whatItIs')} className="d-what">
          {flow.context ? <p>{flow.context}</p> : null}
          {flow.why ? <KeyValue name={t('dt.why')}>{flow.why}</KeyValue> : null}
          {flow.next ? <KeyValue name={t('dt.next')}>{flow.next}</KeyValue> : null}
          {flow.apps ? (
            <KeyValue name={t('it.apps')}>
              <span className="c-chips">
                {flow.apps.map((app) => {
                  return <span key={app}>{app}</span>;
                })}
              </span>
            </KeyValue>
          ) : null}
        </Block>
      ) : null}
      {view.noWork && flow.said === undefined ? <p className="d-empty">{t('nw.empty')}</p> : null}
      {flow.steps && flow.steps.length > 0 ? (
        <Block title={`${t('fl.steps')} · ${card.steps.done}/${card.steps.total}`}>
          <Checklist items={flow.steps} numbered />
        </Block>
      ) : null}
      {flow.checks && flow.checks.length > 0 ? (
        <Block
          title={`${t('fl.checks')} · ${card.checks.done}/${card.checks.total}${flow.tracker ? ` · ${flow.tracker}` : ''}`}
        >
          <Checklist items={flow.checks} numbered={false} />
        </Block>
      ) : null}
      {card.waiting ? (
        <Block title={t('it.waiting')} className="d-waiting">
          <p>{card.waiting}</p>
          {answer === undefined ? null : (
            <button
              type="button"
              className="mini"
              title={answer}
              aria-label={`${t('dt.copy')}: ${answer}`}
              onClick={() => {
                return props.onCopy(answer);
              }}
            >
              {t('nd.copyAnswer')}
            </button>
          )}
        </Block>
      ) : null}
      <Block title={t('dt.delivery')}>
        {prs.length === 0 ? <p className="dim">{t('dt.noPr')}</p> : null}
        {prs.map((pr) => {
          return (
            <div key={`${pr.repo}#${pr.n}`} className="prh">
              <a
                className="pa"
                href={BoardURL.safe({ value: BoardAgentInfo.prHref({ pr }) })}
                target="_blank"
                rel="noopener"
                translate="no"
              >
                {BoardAgentInfo.labelOf({ pr })}
              </a>
              <span className={pr.ci === 'fail' ? 'bad' : undefined}>
                <span
                  className={`lamp ci-${pr.merged ? 'merged' : (pr.ci ?? 'none')}`}
                  aria-hidden="true"
                />{' '}
                {t(pr.merged ? 'ci.merged' : (CI_WORDS[pr.ci ?? ''] ?? 'ci.none'))}
              </span>
            </div>
          );
        })}
        <KeyValue name={t('it.deploys')} className={card.deploys.length === 0 ? 'dim' : undefined}>
          {card.deploys.length === 0 ? t('dt.none') : card.deploys.join(', ')}
        </KeyValue>
      </Block>
      <Tokens tokens={flow.tokens} />
      <Milestones view={view} />
      <Block title={`${t('dt.all')} · ${all.length}`}>
        <button
          type="button"
          className="tgl d-all"
          aria-expanded={everything}
          onClick={() => {
            return setEverything(!everything);
          }}
        >
          {t(everything ? 'dt.hide' : 'dt.show')}
        </button>
        {everything ? (
          <ul className="ev evs">
            {all.map((event) => {
              return <EventLine key={event.id} event={event} />;
            })}
          </ul>
        ) : null}
      </Block>
      {commands.length === 0 ? null : (
        <Block title={t('dt.commands')} className="cmds">
          {commands.map(({ state, command }) => {
            return (
              <button
                key={state}
                type="button"
                aria-label={`${t('dt.copy')}: ${command}`}
                onClick={() => {
                  return props.onCopy(command);
                }}
              >
                {`vulcan flow set ${flow.id} ${state}`}
              </button>
            );
          })}
        </Block>
      )}
    </div>
  );
};

/** The panel beside the work: the flow that was picked, with its code to copy and the commands that set its state. */
export const DetailPanel = (props: {
  view: IFlowView | undefined;
  data: IBoardData;
  holderState: TAgentStatus;
  onClose: () => void;
  onCopy: (text: string) => void;
}) => {
  const { t } = useUi();
  const { view } = props;

  return (
    <aside
      className="panel fr"
      id="detail"
      hidden={view === undefined}
      aria-labelledby={view === undefined ? undefined : 'detailTitle'}
    >
      {view === undefined ? null : (
        <>
          <div className="top">
            <span className="code" translate="no">
              {view.flow.id}
            </span>
            <span className="sp" />
            <button
              type="button"
              className="mini"
              data-copy={view.flow.id}
              title={t('dt.copyKey')}
              onClick={() => {
                return props.onCopy(view.flow.id);
              }}
            >
              {t('dt.copyCode')}
            </button>
            <button
              type="button"
              className="mini c-x"
              title={t('dt.closeKey')}
              onClick={props.onClose}
            >
              {t('Đóng')}
            </button>
          </div>
          <FlowBody
            key={view.flow.id}
            view={view}
            data={props.data}
            holderState={props.holderState}
            onCopy={props.onCopy}
          />
        </>
      )}
    </aside>
  );
};
