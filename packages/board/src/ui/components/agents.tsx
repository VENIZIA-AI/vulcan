import { useState } from 'react';

import { FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IFoldedFlow, IRulesShare } from '@venizia/vulcan/board/shared';
import { BoardStateWords } from '../common/constants.ts';
import type { IAgentRow } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import type { IAgentCard } from '../state/cards.ts';
import { BoardRules } from '../state/rules.ts';
import { BoardTime } from '../state/time.ts';
import { BoardWork } from '../state/work.ts';
import { BoardFace, Mascot } from './face.tsx';

/** The mark beside a state word, so the state never rests on colour alone. */
const MARKS: Record<string, string> = { working: '●', you: '◐', idle: '○', blocked: '◌' };

/** What an agent read and wrote in the flows of the board, its subagents included. */
const toTokens = (opts: { flows: IFoldedFlow[]; name: string }): number => {
  return opts.flows.reduce((sum, flow) => {
    return (
      sum +
      (flow.tokens?.agents ?? [])
        .filter((row) => {
          return row.name === opts.name || row.name.startsWith(`${opts.name} (`);
        })
        .reduce((part, row) => {
          return part + BoardWork.readOf({ counts: row }) + row.output;
        }, 0)
    );
  }, 0);
};

/** A count as a terminal prints it: 41.6M, 33k, 82. */
export const toShortCount = (opts: { value: number }): string => {
  const { value } = opts;

  if (value >= 1e6) {
    return `${(value / 1e6).toFixed(1)}M`;
  }

  return value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(value);
};

/** One agent: its face, name, state, what it does now, and its counts. */
const AgentRow = (props: {
  row: IAgentRow;
  card: IAgentCard;
  shape: string;
  tokens: number;
  picked: boolean;
  rail: boolean;
  onPick: () => void;
}) => {
  const { t } = useUi();
  const { row, card } = props;
  const [listed, setListed] = useState(false);
  const unanswered = row.st === 'idle' && card.pending > 0;
  const flow = row.flow === null || row.flow === FlowFoldConstants.UNSORTED ? '' : ` · ${row.flow}`;
  const now = `${row.text}${flow}`;
  const counts = `${card.pending} ${t('ag.pendingShort')} · ${card.prs} pr · ${card.today} ${t('ag.eventsShort')}`;

  if (props.rail) {
    return (
      <div className={`arow rail${props.picked ? ' on' : ''}`} data-agent={row.n}>
        <button
          type="button"
          className="pick rail"
          aria-pressed={props.picked}
          aria-label={`${row.n}, ${t(BoardStateWords.WORD[row.st])}`}
          title={`${row.n} · ${t(BoardStateWords.WORD[row.st])}`}
          onClick={props.onPick}
        >
          <span className="face">
            <Mascot state={row.st} name={row.n} shape={props.shape} />
          </span>
          <span className={`st st-${row.st} dot`} aria-hidden="true">
            {MARKS[row.st]}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className={`arow${props.picked ? ' on' : ''}`} data-agent={row.n}>
      <button
        type="button"
        className={`pick${unanswered ? ' has-un' : ''}`}
        aria-pressed={props.picked}
        title={card.role}
        onClick={props.onPick}
      >
        <span className="face">
          <Mascot state={row.st} name={row.n} shape={props.shape} />
        </span>
        <span className="nm">
          <b translate="no">{row.n}</b>
          {card.lane === undefined ? null : <i>{`${t('ag.under')} ${card.lane}`}</i>}
          {card.role === undefined ? null : <i>{card.role}</i>}
        </span>
        <span className={`st st-${row.st}`}>
          {t(BoardStateWords.WORD[row.st])} <span aria-hidden="true">{MARKS[row.st]}</span>
        </span>
        {unanswered ? <span className="un">{`${card.pending} ${t('ag.unanswered')}`}</span> : null}
        <span className="now">{now}</span>
        <span className="x1">
          {`token ${toShortCount({ value: props.tokens })} · ${row.lastAt === null ? '—' : BoardTime.clock({ iso: row.lastAt })}`}
        </span>
        <span className="x2" title={t('ag.countsTip')}>
          {counts}
        </span>
      </button>
      {card.pending === 0 ? null : (
        <div className="pend">
          <button
            type="button"
            className="tgl"
            aria-expanded={listed}
            aria-controls={`pend-${row.n}`}
            aria-label={`${card.pending} ${t('ag.pendingShort')}: ${t(listed ? 'ag.hidePending' : 'ag.showPending')}`}
            onClick={() => {
              return setListed(!listed);
            }}
          >
            {t(listed ? 'ag.hidePending' : 'ag.showPending')}
          </button>
          {listed ? (
            <ul id={`pend-${row.n}`} className="pendl">
              {card.unanswered.map((one) => {
                return (
                  <li key={one.id}>
                    <b translate="no">{one.from}</b>
                    <span>{BoardTime.clock({ iso: one.ts })}</span>
                    <span>{one.summary}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
};

/**
 * The agents, one compact row each, in the roster's order. A row narrows the work to that agent;
 * the header button shows everyone again.
 */
export const AgentSide = (props: {
  rows: IAgentRow[];
  cards: Record<string, IAgentCard>;
  flows: IFoldedFlow[];
  rules: IRulesShare[];
  shapes: Record<string, string>;
  picked: string | null;
  onPick: (name: string | null) => void;
  rail: boolean;
  onRail: () => void;
}) => {
  const { t } = useUi();

  return (
    <aside className={`side${props.rail ? ' rail' : ''}`} id="dock" aria-label={t('ag.title')}>
      <div className="dockhead">
        {props.rail ? null : (
          <button
            type="button"
            className="all"
            id="dockAll"
            aria-pressed={props.picked === null}
            onClick={() => {
              return props.onPick(null);
            }}
          >
            <span>{t('ag.title')}</span>
            <span className="num">{props.rows.length}</span>
          </button>
        )}
        <button
          type="button"
          className="fold"
          id="dockFold"
          aria-expanded={!props.rail}
          aria-controls="dock"
          aria-label={t(props.rail ? 'ag.unfold' : 'ag.fold')}
          title={t(props.rail ? 'ag.unfold' : 'ag.fold')}
          onClick={props.onRail}
        >
          <span aria-hidden="true">{props.rail ? '>' : '<'}</span>
        </button>
      </div>
      <div className="agents">
        {props.rows.map((row) => {
          return (
            <AgentRow
              key={row.n}
              row={row}
              card={props.cards[row.n]}
              shape={BoardFace.shapeOf({ name: row.n, shapes: props.shapes })}
              tokens={toTokens({ flows: props.flows, name: row.n })}
              picked={props.picked === row.n}
              rail={props.rail}
              onPick={() => {
                return props.onPick(props.picked === row.n ? null : row.n);
              }}
            />
          );
        })}
      </div>
      {props.rail || props.rules.length === 0 ? null : (
        <p className="rules" title={t('ag.rulesTitle')}>
          {`${t('ag.rules')} ${BoardRules.line({ shares: props.rules })}`}
        </p>
      )}
    </aside>
  );
};
