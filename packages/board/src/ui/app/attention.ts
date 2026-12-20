import { useEffect, useRef } from 'react';

import { BoardAttention } from '../state/attention.ts';
import type { INeedRow } from '../state/lists.ts';

const ICON_ID = 'boardAttentionIcon';

/**
 * Tells the owner from another tab: the icon has the colour of the worst state and, when they opted in, the browser allowed
 * it and the tab is hidden, a notification says what is new. The first look only learns what is there.
 */
export const useAttention = (opts: { needs: INeedRow[]; notify: boolean; label: string }): void => {
  const { needs, notify, label } = opts;
  const seen = useRef<Set<string> | null>(null);
  const worst = BoardAttention.worstOf({ needs });

  useEffect(() => {
    const existing = document.getElementById(ICON_ID);
    const link = existing instanceof HTMLLinkElement ? existing : document.createElement('link');

    link.id = ICON_ID;
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    const style = getComputedStyle(document.documentElement);

    link.href = BoardAttention.iconOf({
      worst,
      colours: BoardAttention.coloursOf({
        read: (token) => {
          return style.getPropertyValue(token).trim();
        },
      }),
    });

    if (existing === null) {
      document.head.append(link);
    }
  }, [worst]);

  useEffect(() => {
    const known = seen.current;

    seen.current = new Set(
      needs.map((need) => {
        return need.id;
      }),
    );

    if (known === null || !notify || !document.hidden || typeof Notification === 'undefined') {
      return;
    }

    if (Notification.permission !== 'granted') {
      return;
    }

    const freshNeeds = BoardAttention.freshOf({ needs, seen: known });

    for (const need of freshNeeds) {
      new Notification(`${label}: ${need.text}`, { body: `${need.agent} · ${need.flow}` });
    }
  }, [needs, notify, label]);
};
