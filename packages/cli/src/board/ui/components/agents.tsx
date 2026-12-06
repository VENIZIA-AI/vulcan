import { useState } from 'react';
import type { ReactNode } from 'react';
import { BoardStateWords, BoardUiConstants } from '../common/constants.ts';
import type { IAgentRow } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import { BoardLatest } from '../state/latest.ts';
import type { IAgentCard } from '../state/cards.ts';
import { BoardTime } from '../state/time.ts';
import { BoardFace, Mascot } from './face.tsx';
import { BoardFoldConstants } from '../../../events/fold/constants.ts';

/** The colour of a state's badge. */
export const AGENT_TONES: Record<string, string> = {
  you: 'ask',
  blocked: 'ask',
  working: 'work',
  idle: 'idle',
};

const Pair = (props: { label: string; children: ReactNode }) => (
  <div className="a-line">
    <span className="c-k">{props.label}</span> <span className="c-v">{props.children}</span>
  </div>
);

/** One agent: who it is, what it is doing now, what it said last, and how busy it was. A click filters the work to it. */
const AgentCard = (props: {
  row: IAgentRow;
  card: IAgentCard;
  shape: string;
  picked: boolean;
  compact: boolean;
  onPick: (name: string) => void;
}) => {
  const { t, now } = useUi();
  const { row, card } = props;
  const clock = (iso: string): string => BoardTime.clock({ iso });
  const who = [
    card.role,
    card.lane ? `${t('ag.under')} ${card.lane}` : undefined,
    card.harness,
    card.model,
  ]
    .filter(Boolean)
    .join(' · ');
  const since = card.since ? ` · ${BoardTime.ago({ iso: card.since, now, translate: t })}` : '';

  const face = (
    <span className="c-face">
      <Mascot state={row.st} name={row.n} shape={props.shape} />
    </span>
  );
  const badge = (
    <span
      className={`c-badge b-${AGENT_TONES[row.st]}`}
    >{`${t(BoardStateWords.PILL[row.st])}${since}`}</span>
  );
  const pick = {
    'data-agent': row.n,
    tabIndex: 0,
    'aria-pressed': props.picked,
    onClick: () => props.onPick(row.n),
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        props.onPick(row.n);
      }
    },
  };

  if (props.compact) {
    return (
      <div
        className={`c-card c-compact cell ${row.st}${props.picked ? ' sel' : ''}`}
        role="button"
        {...pick}
      >
        {face}
        <div className="c-grow">
          <div className="c-top">
            <span className="c-nm">{row.n}</span>
            {badge}
          </div>
          {card.workingOn ? <div className="c-id">{card.workingOn.flow.id}</div> : null}
        </div>
        {row.st === 'you' ? (
          <span className="c-ask" role="img" aria-label={t('ag.asking')} title={t('ag.asking')} />
        ) : null}
      </div>
    );
  }

  return (
    <div className={`c-card cell ${row.st}${props.picked ? ' sel' : ''}`} role="button" {...pick}>
      <div className="c-head">
        {face}
        <div className="c-grow">
          <div className="c-top">
            <span className="c-nm">{row.n}</span>
            {badge}
          </div>
          {who ? <div className="c-role">{who}</div> : null}
        </div>
      </div>
      <div className="c-body">
        {card.workingOn ? (
          <Pair label={t('ag.working')}>
            {card.workingOn.flow.title} <small>{card.workingOn.flow.id}</small>
          </Pair>
        ) : null}
        {row.ask ? <Pair label={t('ag.asking')}>{`"${row.ask}"`}</Pair> : null}
        {card.activity ? (
          <Pair label={t('ag.latest')}>
            {BoardLatest.activityOf({ activity: card.activity, translate: t })}{' '}
            <small>{clock(card.activity.ts)}</small>
          </Pair>
        ) : null}
        {card.message ? (
          <Pair label={t('ag.message')}>
            {BoardLatest.textOf({ event: card.message, translate: t })}{' '}
            <small>{clock(card.message.ts)}</small>
          </Pair>
        ) : null}
      </div>
      <div className="c-foot">
        <span>
          {t('ag.prs')} <b>{card.prs}</b>
        </span>
        <span>
          {t('ag.pending')} <b>{card.pending}</b>
        </span>
        <span>
          <b>{card.today}</b> {t('ag.today')}
        </span>
      </div>
    </div>
  );
};

/** The left pane: the agents heard from in the last day, each a card; the others are folded under Earlier. */
export const AgentPane = (props: {
  rows: IAgentRow[];
  cards: Record<string, IAgentCard>;
  shapes: Record<string, string>;
  picked: string | null;
  details: boolean;
  onDetails: (value: boolean) => void;
  onPick: (name: string) => void;
}) => {
  const { t, now } = useUi();
  const [earlierOpen, setEarlierOpen] = useState(false);
  const limit = now - BoardUiConstants.EARLIER_HOURS * BoardFoldConstants.HOUR_MS;
  const isRecent = (row: IAgentRow): boolean =>
    row.lastAt !== null && Date.parse(row.lastAt) >= limit;
  const recent = props.rows.filter(isRecent);
  const earlier = props.rows.filter((row) => !isRecent(row));
  const cardOf = (row: IAgentRow) => (
    <AgentCard
      key={row.n}
      row={row}
      card={props.cards[row.n]}
      shape={BoardFace.shapeOf({ name: row.n, shapes: props.shapes })}
      picked={props.picked === row.n}
      compact={!props.details}
      onPick={props.onPick}
    />
  );

  return (
    <section className="c-pane" id="dock" aria-label={t('Các agent đang chạy')}>
      <div className="c-ph">
        <h2>{t('pn.agents')}</h2>
        <span className="c-n num">{recent.length}</span>
        <button
          className="btn c-tg"
          type="button"
          aria-pressed={props.details}
          onClick={() => props.onDetails(!props.details)}
        >
          {t('ag.details')}
        </button>
      </div>
      <div className="c-scroll">
        {props.rows.length === 0 ? <p className="c-empty">{t('chưa có agent')}</p> : null}
        {recent.map(cardOf)}
        {earlier.length > 0 ? (
          <button
            className="btn c-loose"
            type="button"
            aria-expanded={earlierOpen}
            onClick={() => setEarlierOpen(!earlierOpen)}
          >
            {`${t('ag.earlier')} (${earlier.length})`}
          </button>
        ) : null}
        {earlierOpen ? earlier.map(cardOf) : null}
      </div>
    </section>
  );
};
