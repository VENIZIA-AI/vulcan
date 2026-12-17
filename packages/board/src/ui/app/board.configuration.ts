import { configuration, CoreBindings, provide } from '@venizia/ardor';
import type {
  II18nProviderOptions,
  IRestDataProviderOptions,
  TAuthProviderOptions,
} from '@venizia/ardor';
import { BoardLanguages, BoardTables } from '../common/constants.ts';
import { DICTIONARY } from '../i18n/dictionary.ts';

/** Vietnamese is the source text: a key with no entry in a language is its own text, so each language lists every key. */
const messagesOf = (opts: { own: Record<string, string> }): Record<string, string> => {
  // The action words of a line are translated too; a word that is the same in both languages has no entry of its own.
  const keys = new Set([
    ...Object.keys(DICTIONARY.en),
    ...Object.keys(DICTIONARY.vi),
    ...Object.values(BoardTables.KIND_TEXT),
  ]);

  return Object.fromEntries(
    [...keys].map((key) => {
      return [key, opts.own[key] ?? key];
    }),
  );
};

/** The board's providers: no sign-in, a data provider that never calls the network, and the page's two languages. */
@configuration()
export class BoardConfiguration {
  @provide({ key: CoreBindings.REST_DATA_PROVIDER_OPTIONS })
  rest(): IRestDataProviderOptions {
    return { url: '/' };
  }

  @provide({ key: CoreBindings.AUTH_PROVIDER_OPTIONS })
  auth(): TAuthProviderOptions {
    return { use: false };
  }

  @provide({ key: CoreBindings.I18N_PROVIDER_OPTIONS })
  i18n(): II18nProviderOptions {
    return {
      i18nSources: {
        [BoardLanguages.EN]: messagesOf({ own: DICTIONARY.en }),
        [BoardLanguages.VI]: messagesOf({ own: DICTIONARY.vi }),
      },
      languages: [
        { locale: BoardLanguages.EN, name: 'English' },
        { locale: BoardLanguages.VI, name: 'Tiếng Việt' },
      ],
    };
  }
}
