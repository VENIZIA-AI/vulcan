import { useState } from 'react';
import type { ReactNode } from 'react';
import { FlowSources } from '@venizia/vulcan/board/shared';
import type {
  IFlowEvent,
  IFlowTokenRow,
  IFlowTokens,
  TFlowItem,
} from '@venizia/vulcan/board/shared';
import { BoardURL } from '../app/url.ts';
import { BoardTables } from '../common/constants.ts';
import type { IFlowView } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import { BoardFlowChanges } from '../state/flow-changes.ts';
import { BoardTime } from '../state/time.ts';
import { BoardWork } from '../state/work.ts';
import { toShortCount } from './agents.tsx';

const MILESTONES: Record<string, string> = {
  decision: 'ms.decision',
  merge: 'ms.merge',
  release: 'ms.deploy',
};

/** The fields of the API a count comes from, in the order the detail lists them. */
const TOKEN_FIELDS = [
  { api: 'input_tokens', key: 'input' },
  { api: 'cache_read_input_tokens', key: 'cacheRead' },
  { api: 'cache_creation_input_tokens', key: 'cacheWrite' },
  { api: 'output_tokens', key: 'output' },
  { api: 'output_tokens_details.thinking_tokens', key: 'thinking' },
] as const;

/** A framed block of the panel, its title set into the top edge. */
export const Block = (props: { title: string; className?: string; children: ReactNode }) => {
  return (
    <section className={`blk${props.className ? ` ${props.className}` : ''}`}>
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
};

/** A key and its value, in two columns. */
export const KeyValue = (props: { name: string; className?: string; children: ReactNode }) => {
  return (
    <div className={`kv${props.className ? ` ${props.className}` : ''}`}>
      <span className="k">{props.name}</span>
      <span className="v">{props.children}</span>
    </div>
  );
};

/** A list of a flow line, the done ones ticked and the first open one marked as current. */
export const Checklist = (props: { items: TFlowItem[]; numbered: boolean }) => {
  const { t } = useUi();
  const current = props.items.findIndex((item) => {
    return !item.done;
  });

  return (
    <ol className={props.numbered ? 'steps' : 'chk'}>
      {props.items.map((item, index) => {
        const state = item.done ? 'done' : index === current ? 'cur' : '';

        return (
          <li key={`${index}:${item.text}`} className={state || undefined}>
            <span className="m" aria-hidden="true">
              {props.numbered ? { done: '✓', cur: '›', '': ' ' }[state] : item.done ? '[x]' : '[ ]'}
            </span>
            {props.numbered ? null : (
              <span className="sr">{t(item.done ? 'sp.done' : 'sp.left')}: </span>
            )}
            {props.numbered ? <span className="n">{item.n ?? index + 1}</span> : null}
            <span className="t">{item.text}</span>
            {props.numbered ? <em>{t(`sp.${state || 'left'}`)}</em> : null}
          </li>
        );
      })}
    </ol>
  );
};

/**
 * The tokens of a flow, in total, then by agent and by model: what was read, the share from the cache, what was
 * written and the part spent thinking. The counts of the API are behind a toggle. Numbers only, no money.
 */
export const Tokens = (props: { tokens: IFlowTokens | undefined }) => {
  const { t } = useUi();
  const [fields, setFields] = useState(false);
  const { tokens } = props;

  if (tokens === undefined) {
    return (
      <Block title={t('tk.title')}>
        <p className="dim">{t('tk.none')}</p>
      </Block>
    );
  }

  const count = (value: number | undefined): string => {
    return value === undefined ? BoardWork.UNKNOWN : value.toLocaleString('en-US');
  };

  const rows: IFlowTokenRow[] = [
    { ...tokens, name: t('tk.total') },
    ...(tokens.agents.length > 1 ? tokens.agents : []),
    ...(tokens.models.length > 1 ? tokens.models : []),
  ];

  return (
    <Block title={t('tk.title')} className="d-tokens">
      <table className="tt">
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{t('tk.read')}</th>
            <th scope="col">{t('tk.cache')}</th>
            <th scope="col">{t('tk.written')}</th>
            <th scope="col">{t('tk.thinkingHead')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const share = BoardWork.cacheShareOf({ counts: row });
            const thinking =
              row.thinking === undefined || !row.thinkingOf
                ? BoardWork.UNKNOWN
                : `${toShortCount({ value: row.thinking })} ${Math.floor((row.thinking * 100) / row.thinkingOf)}%`;

            return (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td title={count(BoardWork.readOf({ counts: row }))}>
                  {toShortCount({ value: BoardWork.readOf({ counts: row }) })}
                </td>
                <td>{share === undefined ? BoardWork.UNKNOWN : `${share}%`}</td>
                <td title={count(row.output)}>{toShortCount({ value: row.output })}</td>
                <td>{thinking}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button
        type="button"
        className="tgl d-fields"
        aria-expanded={fields}
        onClick={() => {
          return setFields(!fields);
        }}
      >
        {t('tk.fields')}
      </button>
      {fields ? (
        <div className="fields">
          <p className="note">{t('tk.inputNote')}</p>
          {rows.map((row) => {
            return (
              <div key={row.name}>
                {rows.length > 1 ? <p className="sub">{row.name}</p> : null}
                <dl className="api">
                  {TOKEN_FIELDS.map((field) => {
                    return (
                      <div key={field.api} className="kv">
                        <dt className="k">{field.api}</dt>
                        <dd className="v">{count(row[field.key])}</dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            );
          })}
        </div>
      ) : null}
    </Block>
  );
};

/** The lines that mark the flow's way: opened, decided, merged, deployed. Newest first. */
export const Milestones = (props: { view: IFlowView }) => {
  const { t } = useUi();
  const lines = props.view.evs
    .filter((event, index) => {
      return index === 0 || event.action in MILESTONES;
    })
    .map((event, index) => {
      return {
        event,
        tag: index === 0 ? 'ms.open' : MILESTONES[event.action],
        text: event.summary,
      };
    });
  // A state the flow moved to; its first one is what "Opened" already says.
  const moves = BoardFlowChanges.of({ events: props.view.flow.events }).flatMap(
    ({ event, state }) => {
      return state?.from === undefined
        ? []
        : [
            {
              event,
              tag: BoardTables.STATE_TEXT[state.to] ?? state.to,
              text: event.next ?? event.summary,
            },
          ];
    },
  );
  const shown = new Set(
    lines.map(({ event }) => {
      return event.id;
    }),
  );
  const marks = [
    ...lines,
    ...moves.filter(({ event }) => {
      return !shown.has(event.id);
    }),
  ].sort((left, right) => {
    return right.event.ts.localeCompare(left.event.ts);
  });

  return (
    <Block title={`${t('dt.milestones')} · ${marks.length}`}>
      <div className="ev">
        {marks.map(({ event, tag, text }) => {
          return (
            <div key={event.id} className="el d-u">
              <time dateTime={event.ts}>{BoardTime.clock({ iso: event.ts })}</time>
              <span className="tg">{t(tag)}</span> <span className="tx">{text}</span>
            </div>
          );
        })}
      </div>
    </Block>
  );
};

/** One line of a flow: when, who to whom, what, and where it came from when that changes how to read it. */
export const EventLine = (props: { event: IFlowEvent }) => {
  const { t } = useUi();
  const { event } = props;
  const approx = BoardTime.isApproximate({ source: event.source });
  const link = BoardURL.safe({ value: event.link });
  const word = BoardTables.KIND_TEXT[event.action];
  const hosts: Record<string, string> = {
    [FlowSources.GITHUB]: 'GitHub',
    [FlowSources.GITLAB]: 'GitLab',
  };
  const origin = approx ? t('giờ ước lượng') : (hosts[event.source ?? ''] ?? '');
  let route = '';

  if (event.incoming && event.from) {
    route = ` ← ${event.from}`;
  } else if (!event.incoming && event.to) {
    route = ` → ${event.to}`;
  }

  return (
    <li className={`el${event.plumbing ? ' pl' : ''}${event.status === 'fail' ? ' fail' : ''}`}>
      <time dateTime={event.ts}>{`${approx ? '≈' : ''}${BoardTime.clock({ iso: event.ts })}`}</time>
      <span className="tg who">
        <b>{event.actor}</b>
        {route}
        {` ${word ? t(word) : event.action}${event.attempt && event.attempt > 1 ? `${t(' lần ')}${event.attempt}` : ''}`}
      </span>{' '}
      <span className="tx">{event.summary}</span>
      {link ? (
        <a
          className="lk"
          href={BoardURL.safe({ value: event.link })}
          target="_blank"
          rel="noopener"
        >
          {link.replace(/^https:\/\/github\.com\//, '')}
        </a>
      ) : null}
      {origin ? <span className="src">{origin}</span> : null}
    </li>
  );
};
