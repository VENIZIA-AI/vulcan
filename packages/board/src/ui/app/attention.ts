import { useEffect, useRef } from 'react';
import { BoardAttention } from '../state/attention.ts';
import type { INeedRow } from '../state/lists.ts';

const ICON_ID = 'boardAttentionIcon';

/**
 * Tells the owner from another tab: the title carries the count of what needs them, the icon the worst state, and, when
 * they opted in and the browser allowed it, a notification says what is new. The first look only learns what is there.
 */
export const useAttention = (opts: {
  needs: INeedRow[];
  title: string;
  notify: boolean;
  label: string;
}): void => {
  const { needs, title, notify, label } = opts;
  const seen = useRef<Set<string> | null>(null);
  const worst = BoardAttention.worstOf({ needs });

  useEffect(() => {
    document.title = BoardAttention.titleOf({ title, count: needs.length });
  }, [title, needs.length]);

  useEffect(() => {
    const existing = document.getElementById(ICON_ID);
    const link = existing instanceof HTMLLinkElement ? existing : document.createElement('link');

    link.id = ICON_ID;
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    const style = getComputedStyle(document.documentElement);

    link.href = BoardAttention.iconOf({
      worst,
      colours: BoardAttention.coloursOf({ read: (token) => style.getPropertyValue(token).trim() }),
    });

    if (existing === null) {
      document.head.append(link);
    }
  }, [worst]);

  useEffect(() => {
    const known = seen.current;

    seen.current = new Set(needs.map((need) => need.id));

    if (known === null || !notify || typeof Notification === 'undefined') {
      return;
    }

    if (Notification.permission !== 'granted') {
      return;
    }

    for (const need of BoardAttention.freshOf({ needs, seen: known })) {
      new Notification(`${label}: ${need.text}`, { body: `${need.agent} · ${need.flow}` });
    }
  }, [needs, notify, label]);
};
