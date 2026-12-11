import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { FlowFoldConstants } from '@venizia/vulcan/board/shared';
import type { IFoldedFlow } from '@venizia/vulcan/board/shared';
import { BoardStateWords } from '../common/constants.ts';
import type { IAgentRow } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import type { IAgentCard } from '../state/cards.ts';
import { BoardTime } from '../state/time.ts';
import { BoardWork } from '../state/work.ts';
import { BoardFace, Mascot } from './face.tsx';

/** The mark beside a state word, so the state never rests on colour alone. */
const MARKS: Record<string, string> = { working: '●', you: '◐', idle: '○', blocked: '◌' };

/** What an agent read and wrote in the flows of the board, its subagents included. */
const toTokens = (opts: { flows: IFoldedFlow[]; name: string }): number =>
  opts.flows.reduce(
    (sum, flow) =>
      sum +
      (flow.tokens?.agents ?? [])
        .filter((row) => row.name === opts.name || row.name.startsWith(`${opts.name} (`))
        .reduce((part, row) => part + BoardWork.readOf({ counts: row }) + row.output, 0),
    0,
  );

/** A count as a terminal prints it: 41.6M, 33k, 82. */
export const toShortCount = (opts: { value: number }): string => {
  const { value } = opts;

  if (value >= 1e6) {
    return `${(value / 1e6).toFixed(1)}M`;
  }

  return value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(value);
};

/** One agent: its face, name, state, what it does now, and its counts. The grip moves it in the list. */
const AgentRow = (props: {
  row: IAgentRow;
  card: IAgentCard;
  shape: string;
  tokens: number;
  picked: boolean;
  grabbed: boolean;
  rail: boolean;
  onPick: () => void;
  onGrip: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onDrag: (event: PointerEvent<HTMLButtonElement>) => void;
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
    <div
      className={`arow${props.picked ? ' on' : ''}${props.grabbed ? ' grabbed' : ''}`}
      data-agent={row.n}
    >
      <button
        type="button"
        className="grip"
        aria-pressed={props.grabbed}
        aria-label={`${t('ag.move')} ${row.n}`}
        title={t('ag.moveTip')}
        onKeyDown={props.onGrip}
        onPointerDown={props.onDrag}
        onPointerMove={props.onDrag}
        onPointerUp={props.onDrag}
        onPointerCancel={props.onDrag}
      >
        <span aria-hidden="true">⋮</span>
      </button>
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
            onClick={() => setListed(!listed)}
          >
            {t(listed ? 'ag.hidePending' : 'ag.showPending')}
          </button>
          {listed ? (
            <ul id={`pend-${row.n}`} className="pendl">
              {card.unanswered.map((one) => (
                <li key={`${one.ts}|${one.from}|${one.summary}`}>
                  <b translate="no">{one.from}</b>
                  <span>{BoardTime.clock({ iso: one.ts })}</span>
                  <span>{one.summary}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
};

/**
 * The agents, one compact row each, in the viewer's order (else the roster's). A row narrows the work to that agent;
 * the header button shows everyone again. A grip reorders: drag it, or Space to pick up, arrows to move, Space to drop.
 */
export const AgentSide = (props: {
  rows: IAgentRow[];
  cards: Record<string, IAgentCard>;
  flows: IFoldedFlow[];
  shapes: Record<string, string>;
  picked: string | null;
  order: string[];
  onOrder: (order: string[]) => void;
  onPick: (name: string | null) => void;
  rail: boolean;
  onRail: () => void;
  say: (text: string) => void;
}) => {
  const { t } = useUi();
  const [grabbed, setGrabbed] = useState<{ name: string; from: string[] } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const names = props.rows.map((row) => row.n);
  const ordered = [
    ...props.order.filter((name) => names.includes(name)),
    ...names.filter((name) => !props.order.includes(name)),
  ];

  const moveTo = (opts: { name: string; at: number }): void => {
    const rest = ordered.filter((one) => one !== opts.name);
    const at = Math.max(0, Math.min(rest.length, opts.at));

    props.onOrder([...rest.slice(0, at), opts.name, ...rest.slice(at)]);
  };

  const where = (name: string): string => `${name}, ${ordered.indexOf(name) + 1}/${ordered.length}`;

  const onGrip = (name: string) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = ordered.indexOf(name);

    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      setGrabbed(grabbed === null ? { name, from: ordered } : null);
      props.say(grabbed === null ? `${t('ag.grabbed')} ${where(name)}` : t('ag.dropped'));
    } else if (grabbed?.name === name && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const next = Math.max(
        0,
        Math.min(ordered.length - 1, at + (event.key === 'ArrowUp' ? -1 : 1)),
      );

      event.preventDefault();
      moveTo({ name, at: next });
      props.say(`${name}, ${next + 1}/${ordered.length}`);
    } else if (grabbed?.name === name && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onOrder(grabbed.from);
      setGrabbed(null);
      props.say(t('ag.cancelled'));
    }
  };

  // A pointer drag drops the row where the pointer is, between the middles of the other rows.
  const onDrag = (name: string) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.type === 'pointerdown' && event.button === 0) {
      event.currentTarget.setPointerCapture(event.pointerId);
      setGrabbed({ name, from: ordered });
    } else if (event.type === 'pointermove' && grabbed?.name === name) {
      const rows = [...(list.current?.querySelectorAll<HTMLElement>('.arow') ?? [])];
      const at = rows.filter((one) => {
        const box = one.getBoundingClientRect();

        return one.dataset['agent'] !== name && box.top + box.height / 2 < event.clientY;
      }).length;

      if (at !== ordered.indexOf(name)) {
        moveTo({ name, at });
      }
    } else if (event.type === 'pointerup' || event.type === 'pointercancel') {
      setGrabbed(null);
    }
  };

  return (
    <aside className={`side${props.rail ? ' rail' : ''}`} id="dock" aria-label={t('ag.title')}>
      <div className="dockhead">
        {props.rail ? null : (
          <button
            type="button"
            className="all"
            id="dockAll"
            aria-pressed={props.picked === null}
            onClick={() => props.onPick(null)}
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
      <div className="agents" ref={list}>
        {ordered.map((name) => {
          const row = props.rows.find((one) => one.n === name);

          return row === undefined ? null : (
            <AgentRow
              key={name}
              row={row}
              card={props.cards[name]}
              shape={BoardFace.shapeOf({ name, shapes: props.shapes })}
              tokens={toTokens({ flows: props.flows, name })}
              picked={props.picked === name}
              grabbed={grabbed?.name === name}
              rail={props.rail}
              onPick={() => props.onPick(props.picked === name ? null : name)}
              onGrip={onGrip(name)}
              onDrag={onDrag(name)}
            />
          );
        })}
      </div>
    </aside>
  );
};
