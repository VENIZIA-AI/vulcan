import type { RefObject } from 'react';
import { BoardLanguages } from '../common/constants.ts';
import type { TLiveState } from '../common/types.ts';
import { useUi } from '../i18n/context.ts';
import { BoardUrl } from '../app/url.ts';

/** One line, as a terminal would print it: the name, the counts, the search and the switches, each in brackets. */
export const Header = (props: {
  title: string;
  logo?: string;
  summary: string;
  live?: TLiveState;
  search: string;
  onSearch: (value: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  /** Whether a notification says what is new; `onNotify` is missing where the browser has none. */
  notify: boolean;
  onNotify?: () => void;
  motion: boolean;
  onMotion: () => void;
  font: string;
  onFont: () => void;
  dark: boolean;
  onTheme: () => void;
  language: string;
  onLanguage: () => void;
  onKeys: () => void;
  keysOpen: boolean;
  onReset: () => void;
}) => {
  const { t } = useUi();
  const other = props.language === BoardLanguages.EN ? BoardLanguages.VI : BoardLanguages.EN;

  return (
    <header className="bar">
      {props.logo ? (
        <span className="mark" id="mark">
          <img src={BoardUrl.safe({ value: props.logo, image: true })} alt="" />
        </span>
      ) : null}
      <h1 id="boardTitle">{props.title}</h1>
      <span className="sum" id="sum">
        {props.summary}
      </span>
      {props.live === undefined ? null : (
        <span className={`fresh live-${props.live}`} id="fresh" role="status">
          {t(`live.${props.live}`)}
        </span>
      )}
      <span className="sp" />
      <label className="sr" htmlFor="q">
        {t('hd.search')}
      </label>
      <input
        id="q"
        ref={props.searchRef}
        className="srch"
        type="search"
        placeholder={t('hd.searchHint')}
        autoComplete="off"
        spellCheck={false}
        value={props.search}
        onChange={(event) => props.onSearch(event.target.value)}
      />
      {/* The word says the state, so the button carries no aria-pressed. */}
      {props.onNotify === undefined ? null : (
        <button type="button" className="tb" id="bNotify" onClick={props.onNotify}>
          {`${t('hd.notify')}: ${t(props.notify ? 'hd.on' : 'hd.off')}`}
        </button>
      )}
      <button type="button" className="tb" id="bMotion" onClick={props.onMotion}>
        {`${t('hd.motion')}: ${t(props.motion ? 'hd.on' : 'hd.off')}`}
      </button>
      <button type="button" className="tb" id="bFont" onClick={props.onFont}>
        {`${t('hd.font')}: ${t(props.font === 'mono' ? 'hd.fontMono' : 'hd.fontSystem')}`}
      </button>
      <button
        type="button"
        className="tb"
        id="bTheme"
        aria-label={`${t('hd.theme')}: ${t(props.dark ? 'hd.dark' : 'hd.light')}`}
        onClick={props.onTheme}
      >
        {t(props.dark ? 'hd.dark' : 'hd.light')}
      </button>
      <button
        type="button"
        className="tb"
        id="bLang"
        aria-label={`${t('lang.label')}: ${t(`lang.${props.language}`)} · ${other}`}
        onClick={props.onLanguage}
      >
        <span lang={other}>{other}</span>
      </button>
      <button type="button" className="tb" id="bReset" onClick={props.onReset}>
        {t('hd.reset')}
      </button>
      <button
        type="button"
        className="tb"
        id="bKeys"
        aria-label={t('Phím tắt')}
        aria-expanded={props.keysOpen}
        aria-controls="keys"
        onClick={props.onKeys}
      >
        ?
      </button>
    </header>
  );
};
