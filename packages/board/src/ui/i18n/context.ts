import { createContext, useContext } from 'react';

import { useUntypedTranslate } from '@venizia/ardor';
import type { TTranslate } from '../common/types.ts';

/** The clock of the page, moved every minute: what the page says "ago" against. */
export const NowContext = createContext(0);

/** The translator of the language the page is in (a key is often the Vietnamese text itself), and the clock. */
export const useUi = (): { t: TTranslate; now: number } => {
  return { t: useUntypedTranslate(), now: useContext(NowContext) };
};
