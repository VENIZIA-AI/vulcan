import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { useStoredState } from '@venizia/ardor';
import type { TLiveState } from '../common/types.ts';
import { BoardSnapshot } from './snapshot.ts';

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
export const useLive = (opts: { stream: string | undefined }): TLiveState => {
  const { stream } = opts;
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

        BoardSnapshot.apply({ next });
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

/** What a splitter between two panes sizes, and how far. */
export interface ISplitOptions {
  /** The stored size, under the board's prefix. */
  storageKey: string;
  /** What a screen reader calls the splitter. */
  label: string;
  vertical: boolean;
  min: number;
  max: number;
  /** A drag towards the start makes the pane larger: the pane is after the splitter. */
  inverted?: boolean;
  /** The size the pane has now, when nothing is stored. */
  measure: () => number;
}

/** A window splitter (the WAI-ARIA pattern): drag it, or focus it and use the arrows, Home, End, and Enter to reset. */
export const useSplit = (opts: ISplitOptions) => {
  const { value, setValue, remove } = useStoredState<number | null>({
    key: opts.storageKey,
    defaultValue: null,
  });
  const drag = useRef<{ from: number; size: number } | null>(null);
  const clamp = (size: number): number => Math.max(opts.min, Math.min(opts.max, Math.round(size)));
  const sign = opts.inverted === true ? -1 : 1;
  const now = (): number => value ?? opts.measure();

  const onKeyDown = (event: KeyboardEvent): void => {
    const step = event.shiftKey ? 64 : 16;
    const less = opts.vertical ? 'ArrowLeft' : 'ArrowUp';
    const more = opts.vertical ? 'ArrowRight' : 'ArrowDown';

    switch (event.key) {
      case less:
      case more: {
        setValue(clamp(now() + (event.key === more ? step : -step) * sign));
        break;
      }

      case 'Home': {
        setValue(opts.min);
        break;
      }

      case 'End': {
        setValue(opts.max);
        break;
      }

      case 'Enter': {
        remove();
        break;
      }

      default: {
        return;
      }
    }

    event.preventDefault();
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>): void => {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { from: opts.vertical ? event.clientX : event.clientY, size: now() };
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (drag.current !== null) {
      const at = opts.vertical ? event.clientX : event.clientY;

      setValue(clamp(drag.current.size + (at - drag.current.from) * sign));
    }
  };

  const onPointerUp = (): void => {
    drag.current = null;
  };

  return {
    size: value,
    props: {
      role: 'separator',
      tabIndex: 0,
      'aria-label': opts.label,
      'aria-orientation': opts.vertical ? 'vertical' : 'horizontal',
      'aria-valuemin': opts.min,
      'aria-valuemax': opts.max,
      'aria-valuenow': value ?? undefined,
      title: opts.label,
      onKeyDown,
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onDoubleClick: remove,
    },
    reset: remove,
  } as const;
};
