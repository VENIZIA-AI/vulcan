import { useCallback, useEffect, useRef, useState } from 'react';
import type { IBoardData } from '@venizia/vulcan/board/shared';
import type { TLiveState } from '../common/types.ts';
import { BoardStorage } from './storage.ts';

/** A choice that survives a reload: `allowed` guards against a value some older page wrote. */
export const useStored = <TValue extends string>(opts: {
  key: string;
  initial: TValue;
  allowed: readonly TValue[];
}): [TValue, (value: TValue) => void] => {
  const [value, setValue] = useState<TValue>(() => {
    const kept = BoardStorage.get({ key: opts.key });

    return opts.allowed.find((one) => one === kept) ?? opts.initial;
  });
  const save = useCallback(
    (next: TValue) => {
      BoardStorage.set({ key: opts.key, value: next });
      setValue(next);
    },
    [opts.key],
  );

  return [value, save];
};

/** The time, again every minute: what the page says as "5 min ago" moves without an event. */
export const useNow = (): number => {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);

    return () => clearInterval(timer);
  }, []);

  return now;
};

/** `vulcan board serve`: each snapshot of the stream replaces the data. A dropped stream is retried with a growing wait. */
export const useLive = (opts: {
  data: IBoardData;
  onData: (data: IBoardData) => void;
}): TLiveState => {
  const stream = opts.data.live?.stream;
  const [state, setState] = useState<TLiveState>('wait');

  useEffect(() => {
    if (stream === undefined) {
      return undefined;
    }

    let source: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let failures = 0;

    const connect = (): void => {
      source = new EventSource(stream);

      source.onmessage = (message) => {
        failures = 0;
        const next = JSON.parse(message.data);

        if (next.tooLarge) {
          setState('big');

          return;
        }

        opts.onData(next);
        setState('on');
      };

      source.onerror = () => {
        source?.close();
        setState('off');

        if (!stopped) {
          timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** failures));
          failures += 1;
        }
      };
    };

    connect();

    return () => {
      stopped = true;
      source?.close();
      clearTimeout(timer);
    };
  }, [stream]);

  return state;
};

/** Plays a CSS animation again each time `trigger` changes, but not when the page first draws; none when motion is reduced. */
export const useReplay = (opts: {
  ref: { current: Element | null };
  trigger: unknown;
  className: string;
  when?: boolean;
}): void => {
  const first = useRef(true);

  useEffect(() => {
    const element = opts.ref.current;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!first.current && element && !reduced && opts.when !== false) {
      element.classList.remove(opts.className);
      element.getBoundingClientRect();
      element.classList.add(opts.className);
    }

    first.current = false;
  }, [opts.trigger]);
};

const FOCUSABLE = 'button, select, input, a[href], [tabindex]:not([tabindex="-1"])';

/**
 * A menu or a sheet while it is open: focus moves to its first control, Esc and a press outside it close it (Esc
 * before any other key handler of the page), and with `trap` Tab stays inside it. `onClose` returns the focus.
 */
export const usePopover = (opts: {
  open: boolean;
  panel: { current: HTMLElement | null };
  trigger: { current: HTMLElement | null };
  onClose: () => void;
  trap?: boolean;
}): void => {
  useEffect(() => {
    const panel = opts.panel.current;

    if (!opts.open || panel === null) {
      return undefined;
    }

    const controls = (): HTMLElement[] =>
      [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (control) => control.offsetParent !== null,
      );

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        opts.onClose();

        return;
      }

      const list = controls();

      if (opts.trap !== true || event.key !== 'Tab' || list.length === 0) {
        return;
      }

      const at = list.indexOf(
        document.activeElement instanceof HTMLElement ? document.activeElement : list[0],
      );
      const next = event.shiftKey ? (at <= 0 ? list.length - 1 : at - 1) : (at + 1) % list.length;

      event.preventDefault();
      list[next].focus();
    };

    const onPress = (event: PointerEvent): void => {
      const target = event.target;

      if (
        target instanceof Node &&
        !panel.contains(target) &&
        !opts.trigger.current?.contains(target)
      ) {
        opts.onClose();
      }
    };

    controls()[0]?.focus();
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress);
    };
  }, [opts.open]);
};
