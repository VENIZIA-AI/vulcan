import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  StorageCodecs,
  useCopyToClipboard,
  useDocumentTitle,
  useDocumentVisibility,
  useHtmlLang,
  useMediaQuery,
  useStoredState,
} from '@venizia/ardor';
import { useLocaleState, useRefresh } from 'ra-core';
import { BoardLanguages } from '../common/constants.ts';
import { NowContext, useUi } from '../i18n/context.ts';
import { BoardCards } from '../state/cards.ts';
import { BoardAttention } from '../state/attention.ts';
import { BoardLists, BoardTabs } from '../state/lists.ts';
import type { TBoardTab } from '../state/lists.ts';
import { BoardView } from '../state/view.ts';
import { AgentSide } from '../components/agents.tsx';
import { DetailPanel } from '../components/detail.tsx';
import { Header } from '../components/header.tsx';
import { Keys } from '../components/keys.tsx';
import { NeedsStrip, Ticker } from '../components/panes.tsx';
import { WorkPane } from '../components/work.tsx';
import { useAttention } from './attention.ts';
import { useLive, useNow } from './hooks.ts';
import { BoardSnapshot } from './snapshot.ts';

const SWITCH_CODEC = StorageCodecs.text({ allowed: ['on', 'off'] });

const TAB_CODEC = StorageCodecs.text({ allowed: BoardTabs.values() });

const TYPING = 'input,textarea,select,[contenteditable="true"]';

/** The whole board: the header, the agents, what waits on the owner, the work, the latest lines and the open flow. */
export const Board = () => {
  const data = useSyncExternalStore(BoardSnapshot.subscribe, BoardSnapshot.get);
  const now = useNow();
  const refresh = useRefresh();
  const [locale, setLocale] = useLocaleState();
  const prefix = `board:${data.key}:`;
  const rail = useStoredState({
    key: `${prefix}rail`,
    defaultValue: 'off',
    codec: SWITCH_CODEC,
  });
  const tab = useStoredState<TBoardTab>({
    key: `${prefix}tab`,
    defaultValue: BoardTabs.RUNNING,
    codec: TAB_CODEC,
  });
  const notify = useStoredState({
    key: `${prefix}notify`,
    defaultValue: 'off',
    codec: SWITCH_CODEC,
  });
  const narrow = useMediaQuery({ query: '(max-width: 700px)' });
  // A phone has its own layout, the agents as a strip above the work, so the rail is for wider screens.
  const folded = rail.value === 'on' && !narrow;
  const [agent, setAgent] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [said, setSaid] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const { copy } = useCopyToClipboard();
  const live = useLive({ stream: data.live?.stream });
  const { t } = useUi();
  const visibility = useDocumentVisibility();

  useHtmlLang();
  useEffect(() => {
    return BoardSnapshot.subscribe(refresh);
  }, [refresh]);

  // A tab nobody sees keeps its faces still: no animation runs all day behind another tab.
  useEffect(() => {
    document.documentElement.dataset['tab'] = visibility === 'hidden' ? 'hidden' : 'seen';
  }, [visibility]);

  const views = useMemo(() => {
    return BoardView.flowsOf({ data });
  }, [data]);
  const events = useMemo(() => {
    return BoardView.eventsOf({ data });
  }, [data]);
  const rows = useMemo(() => {
    return BoardView.rowsOf({ data, flows: views, events, translate: t, now });
  }, [data, views, events, t, now]);
  const cards = useMemo(() => {
    return Object.fromEntries(
      rows.map((row) => {
        return [row.n, BoardCards.agentOf({ data, events, row, now })];
      }),
    );
  }, [data, events, rows, now]);
  const items = useMemo(() => {
    return Object.fromEntries(
      views.map((view) => {
        return [view.flow.id, BoardCards.itemOf({ view })];
      }),
    );
  }, [views]);
  const allNeeds = BoardLists.needsOf({ views, agent: null, search: '', now });

  useDocumentTitle({
    title: null,
    appTitle: BoardAttention.titleOf({ title: data.title, count: allNeeds.length }),
  });
  useAttention({
    needs: allNeeds,
    notify: notify.value === 'on',
    label: t('nd.title'),
  });

  // Turning it on asks the browser once; a refusal leaves it off, so the button never says "on" for nothing.
  const onNotify = (): void => {
    if (notify.value === 'on') {
      notify.setValue('off');

      return;
    }

    Notification.requestPermission()
      .then((permission) => {
        return notify.setValue(permission === 'granted' ? 'on' : 'off');
      })
      .catch(() => {
        return notify.setValue('off');
      });
  };

  const countOf = (one: TBoardTab): number => {
    return BoardLists.viewsOf({ views, query: { tab: one, agent, search }, now }).length;
  };

  const counts: Record<TBoardTab, number> = {
    running: countOf(BoardTabs.RUNNING),
    paused: countOf(BoardTabs.PAUSED),
    todo: countOf(BoardTabs.TODO),
    done: countOf(BoardTabs.DONE),
  };
  const shown = views.find((view) => {
    return view.flow.id === open;
  });

  // A search whose matches are all in other tabs opens the first of them; a tab picked afterwards stays.
  const onSearch = (value: string): void => {
    setSearch(value);

    const hasMatch = (one: TBoardTab): boolean => {
      return (
        BoardLists.viewsOf({ views, query: { tab: one, agent, search: value }, now }).length > 0
      );
    };

    const other = BoardTabs.values().find(hasMatch);

    if (value.trim() !== '' && !hasMatch(tab.value) && other !== undefined) {
      tab.setValue(other);
    }
  };

  const work = BoardTabs.values().reduce((sum, one) => {
    return sum + counts[one];
  }, 0);
  const running = BoardLists.viewsOf({
    views,
    query: { tab: BoardTabs.RUNNING, agent: null, search: '' },
    now,
  }).length;
  const summary = `${rows.length} ${t('sm.agents')} · ${running} ${t('sm.running')} · ${allNeeds.length} ${t('sm.needs')} · ${work} ${t('sm.items')}`;

  const say = (text: string): void => {
    return setSaid(text);
  };

  const onCopy = (text: string): void => {
    copy({ value: text }).then(
      (isCopied) => {
        return say(isCopied ? `${t('dt.copied')}: ${text}` : t('dt.notCopied'));
      },
      () => {
        return say(t('dt.notCopied'));
      },
    );
  };

  const openFlow = (id: string): void => {
    if (open === null && document.activeElement instanceof HTMLElement) {
      opener.current = document.activeElement;
    }

    setOpen(id);
  };

  const close = (): void => {
    const inside = document.activeElement?.closest('#detail') !== null;

    setOpen(null);

    // Focus that was in the panel goes back to what opened it.
    if (inside && opener.current?.isConnected) {
      opener.current.focus();
    }

    opener.current = null;
  };

  useEffect(() => {
    if (said === '') {
      return undefined;
    }

    const timer = setTimeout(() => {
      return setSaid('');
    }, 1600);

    return () => {
      return clearTimeout(timer);
    };
  }, [said]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null;

      if (event.key === 'Escape') {
        if (keysOpen) {
          setKeysOpen(false);
        } else if (target === searchRef.current) {
          setSearch('');
          searchRef.current?.blur();
        } else if (open !== null) {
          close();
        }

        return;
      }

      if (target?.closest(TYPING) || event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const buttons = [...document.querySelectorAll<HTMLElement>('#list .rowbtn')];

      // Keys go on from the open row, else from the row that has focus; with neither, j starts at the first and k at the last.
      const rowOf = (node: Element | null): string | undefined => {
        return node?.closest('tr')?.dataset['id'];
      };

      const at = buttons.findIndex((button) => {
        return rowOf(button) === open;
      });
      const focusedAt = buttons.findIndex((button) => {
        return rowOf(button) === rowOf(document.activeElement);
      });
      const from = at === -1 ? focusedAt : at;

      switch (event.key) {
        case '/': {
          event.preventDefault();
          searchRef.current?.focus();
          searchRef.current?.select();
          break;
        }

        case 'j':
        case 'k': {
          event.preventDefault();
          const to =
            event.key === 'j'
              ? Math.min(buttons.length - 1, from + 1)
              : from === -1
                ? buttons.length - 1
                : Math.max(0, from - 1);
          const next = buttons[to];
          const id = rowOf(next ?? null);

          if (next !== undefined && id !== undefined) {
            next.focus();
            openFlow(id);
            // Closing the panel goes back to the row that is open now, not the one the first key opened.
            opener.current = next;
          }

          break;
        }

        case 'c': {
          if (open !== null) {
            onCopy(open);
          }

          break;
        }

        case 'a': {
          rail.setValue(folded ? 'off' : 'on');
          break;
        }

        case '?': {
          setKeysOpen(!keysOpen);
          break;
        }

        default: {
          break;
        }
      }
    };

    document.addEventListener('keydown', onKey);

    return () => {
      return document.removeEventListener('keydown', onKey);
    };
  });

  return (
    <NowContext.Provider value={now}>
      <div className={`board${folded ? ' rail' : ''}`} id="board">
        <button
          type="button"
          className="sr skip"
          onClick={() => {
            return document.getElementById('list')?.focus();
          }}
        >
          {t('ly.skip')}
        </button>
        <Header
          title={data.title}
          logo={data.logo}
          summary={summary}
          live={data.live === undefined ? undefined : live}
          search={search}
          onSearch={onSearch}
          searchRef={searchRef}
          notify={notify.value === 'on'}
          onNotify={typeof Notification === 'undefined' ? undefined : onNotify}
          language={locale}
          onLanguage={() => {
            return setLocale(locale === BoardLanguages.EN ? BoardLanguages.VI : BoardLanguages.EN);
          }}
          onKeys={() => {
            return setKeysOpen(!keysOpen);
          }}
          keysOpen={keysOpen}
        />
        <AgentSide
          rows={rows}
          cards={cards}
          flows={data.flows}
          rules={data.rules ?? []}
          shapes={data.shapes}
          picked={agent}
          rail={folded}
          onRail={() => {
            return rail.setValue(folded ? 'off' : 'on');
          }}
          onPick={(name) => {
            setAgent(name);
            say(name === null ? t('ag.everyone') : `${t('ag.only')} ${name}`);
          }}
        />
        <div className={`right${shown === undefined ? '' : ' pane'}`}>
          <div className="mainc">
            <NeedsStrip
              agent={agent}
              search={search}
              total={allNeeds.length}
              onOpen={openFlow}
              onCopy={onCopy}
            />
            <WorkPane
              tab={tab.value}
              onTab={tab.setValue}
              counts={counts}
              agent={agent}
              search={search}
              nows={Object.fromEntries(
                views.map((view) => {
                  return [view.flow.id, items[view.flow.id]?.now];
                }),
              )}
              noWork={
                new Set(
                  views
                    .filter((view) => {
                      return view.noWork;
                    })
                    .map((view) => {
                      return view.flow.id;
                    }),
                )
              }
              empty={t(
                data.flows.length === 0
                  ? 'Chưa có luồng nào. Bật board.events.hooks.use, hoặc ghi một dòng bằng vulcan event add.'
                  : 'ft.none',
              )}
              selected={open}
              onOpen={openFlow}
            />
            <Ticker agent={agent} search={search} onOpen={openFlow} />
          </div>
          <DetailPanel
            view={shown}
            data={data}
            holderState={
              rows.find((row) => {
                return row.n === shown?.holder;
              })?.st ?? 'working'
            }
            onClose={close}
            onCopy={onCopy}
          />
        </div>
        <Keys open={keysOpen} />
        <div className={`toast${said === '' ? '' : ' on'}`} id="say" role="status">
          {said}
        </div>
      </div>
    </NowContext.Provider>
  );
};
