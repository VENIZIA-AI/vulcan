import type { KeyboardEvent, SyntheticEvent } from 'react';

import { ListBase, useListContext } from 'ra-core';
import { BOARD_LIST, BoardResources } from '../app/data.provider.ts';
import { BoardURL } from '../app/url.ts';
import { useUi } from '../i18n/context.ts';
import { BoardTabs, TAB_LABELS } from '../state/lists.ts';
import type { IWorkRow, TBoardTab } from '../state/lists.ts';
import { BoardTime } from '../state/time.ts';
import { toShortCount } from './agents.tsx';

/** The CI word of a pull request; a merged one says so. */
export const CI_WORDS: Record<string, string> = {
  pass: 'ci.pass',
  fail: 'ci.fail',
  running: 'ci.running',
  merged: 'ci.merged',
};

const COLUMNS = ['col.code', 'col.title', 'col.agent', 'col.steps', 'col.tokens', 'col.age'];

const MAX_SEGMENTS = 6;

/** How far along, as a line of segments: one per step, bright when done. Nothing to show, a dash; no work, says so. */
const Steps = (props: { row: IWorkRow; noWork: boolean }) => {
  const { t } = useUi();
  const { steps } = props.row;

  if (steps === undefined) {
    return <span className="f">{props.noWork ? t('nw.chip') : '—'}</span>;
  }

  // The column holds six segments and the fraction; a longer list is the fraction alone.
  return (
    <>
      {steps.total > MAX_SEGMENTS ? null : (
        <span className="seg" aria-hidden="true">
          {Array.from({ length: steps.total }, (_, index) => {
            return (
              <i key={index} className={index < steps.done ? 'on' : undefined}>
                {index < steps.done ? '━' : '─'}
              </i>
            );
          })}
        </span>
      )}
      <span className="f">{`${steps.done}/${steps.total}`}</span>
    </>
  );
};

/** The tooltip under a row is for a title its column cuts: the row says so when it is hovered or focused. */
const markCut = (event: SyntheticEvent<HTMLElement>): void => {
  const row = event.currentTarget;
  const title = row.querySelector('.c-title');
  const cut = title !== null && title.scrollWidth > title.clientWidth + 1;

  if (cut) {
    row.dataset['cut'] = 'true';
  } else {
    delete row.dataset['cut'];
  }
};

/** The pull request of a row: a link when it has an address; else plain text, so a click on it opens the flow like the rest of the row. */
const PrLink = (props: { pr: NonNullable<IWorkRow['pr']> }) => {
  const { t } = useUi();
  const { pr } = props;
  const inner = (
    <>
      <span className={`lamp ci-${pr.ci ?? 'none'}`} aria-hidden="true" />
      {pr.label} <small>{pr.ci === null ? t('ci.none') : t(CI_WORDS[pr.ci] ?? pr.ci)}</small>
    </>
  );

  return BoardURL.safe({ value: pr.href }) === undefined ? (
    <span className="nolink" translate="no" title={pr.full}>
      {inner}
    </span>
  ) : (
    <a
      href={BoardURL.safe({ value: pr.href })}
      target="_blank"
      rel="noopener"
      translate="no"
      title={pr.full}
    >
      {inner}
    </a>
  );
};

const Row = (props: {
  row: IWorkRow;
  now: string | undefined;
  noWork: boolean;
  selected: boolean;
  onOpen: (id: string) => void;
}) => {
  const { t, now } = useUi();
  const { row } = props;
  const ago = BoardTime.ago({ iso: row.updated, now, translate: t });
  const age = BoardTime.ago({ iso: row.updated, now, translate: t, short: true });
  const ask = row.state === 'ask';

  return (
    <tr
      className={`row${props.selected ? ' on' : ''}${ask ? ' ask' : ''}`}
      data-id={row.id}
      onPointerEnter={markCut}
      onFocus={markCut}
      aria-current={props.selected ? 'true' : undefined}
    >
      <td className="mk" title={ask ? t('st.ask') : undefined}>
        {ask ? <span aria-hidden="true">◐</span> : null}
      </td>
      <td className="cd">
        <button
          type="button"
          className="rowbtn"
          title={row.id}
          aria-label={`${t('wk.open')}: ${row.id} · ${row.title}${ask ? ` · ${t('st.ask')}` : ''}`}
          onClick={() => {
            return props.onOpen(row.id);
          }}
        >
          {row.id}
        </button>
      </td>
      <td className="ti">
        <span className="line">
          <span className="c-title">{row.title}</span>
          {props.now ? <span className="c-now">{props.now}</span> : null}
          {row.state === 'dropped' ? <em>{t('st.dropped')}</em> : null}
        </span>
        <span className="tip" aria-hidden="true">
          {row.title}
        </span>
      </td>
      <td className="ag" translate="no">
        {row.holder}
      </td>
      <td className="sp2">
        <Steps row={row} noWork={props.noWork} />
      </td>
      <td className="tk" title={row.tokens === undefined ? t('tk.none') : String(row.tokens)}>
        {row.tokens === undefined ? '—' : toShortCount({ value: row.tokens })}
      </td>
      <td
        className={`ago${row.stale ? ' stale' : ''}`}
        title={row.stale ? `${ago} · ${t('it.staleTip')}` : ago}
      >
        <time dateTime={row.updated}>{`${row.stale ? '! ' : ''}${age}`}</time>
      </td>
      <td className="pr">{row.pr === undefined ? '—' : <PrLink pr={row.pr} />}</td>
    </tr>
  );
};

/** The rows ra-core lists for the tab, or why there are none. */
const Rows = (props: {
  tab: TBoardTab;
  nows: Record<string, string | undefined>;
  noWork: Set<string>;
  empty: string;
  selected: string | null;
  onOpen: (id: string) => void;
}) => {
  const { t } = useUi();
  const { data } = useListContext<IWorkRow>();

  return (
    <>
      <table className="t-work" aria-labelledby={`tab-${props.tab}`}>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr">{t('st.ask')}</span>
            </th>
            {COLUMNS.map((column) => {
              return (
                <th key={column} scope="col">
                  {t(column)}
                </th>
              );
            })}
            <th scope="col">{t('col.pr')}</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((row) => {
            return (
              <Row
                key={row.id}
                row={row}
                now={props.nows[row.id]}
                noWork={props.noWork.has(row.id)}
                selected={props.selected === row.id}
                onOpen={props.onOpen}
              />
            );
          })}
        </tbody>
      </table>
      {data !== undefined && data.length === 0 ? <p className="empty">{props.empty}</p> : null}
    </>
  );
};

/** The work, by tab, through ra-core's list: the provider answers each tab, agent and search from the snapshot. */
export const WorkPane = (props: {
  tab: TBoardTab;
  onTab: (tab: TBoardTab) => void;
  counts: Record<TBoardTab, number>;
  agent: string | null;
  search: string;
  nows: Record<string, string | undefined>;
  noWork: Set<string>;
  empty: string;
  selected: string | null;
  onOpen: (id: string) => void;
}) => {
  const { t, now } = useUi();
  const tabs = BoardTabs.values();

  // Arrows move along the tabs and select as they go: the list shows at once, so selection follows focus.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const at = tabs.indexOf(props.tab);
    let next: TBoardTab | undefined;

    if (event.key === 'ArrowRight') {
      next = tabs[(at + 1) % tabs.length];
    } else if (event.key === 'ArrowLeft') {
      next = tabs[(at + tabs.length - 1) % tabs.length];
    } else if (event.key === 'Home') {
      next = tabs[0];
    } else if (event.key === 'End') {
      next = tabs[tabs.length - 1];
    }

    if (next !== undefined) {
      event.preventDefault();
      props.onTab(next);
      document.getElementById(`tab-${next}`)?.focus();
    }
  };

  return (
    <section className="work fr" id="work" data-pane="">
      <div className="tabs ft" role="tablist" aria-label={t('wk.tabs')} onKeyDown={onKeyDown}>
        {tabs.map((tab) => {
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`tab-${tab}`}
              data-tab={tab}
              aria-selected={props.tab === tab}
              aria-controls="list"
              aria-label={`${t(TAB_LABELS[tab])} ${props.counts[tab]}`}
              tabIndex={props.tab === tab ? 0 : -1}
              onClick={() => {
                return props.onTab(tab);
              }}
            >
              {t(TAB_LABELS[tab])}
              <b>{props.counts[tab]}</b>
            </button>
          );
        })}
      </div>
      <div
        className="list"
        id="list"
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={`tab-${props.tab}`}
      >
        <ListBase
          resource={BoardResources.WORK}
          filter={{ tab: props.tab, agent: props.agent, search: props.search, now }}
          {...BOARD_LIST}
        >
          <Rows
            tab={props.tab}
            nows={props.nows}
            noWork={props.noWork}
            empty={props.empty}
            selected={props.selected}
            onOpen={props.onOpen}
          />
        </ListBase>
      </div>
    </section>
  );
};
