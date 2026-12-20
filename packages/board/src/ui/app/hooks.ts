import { useEffect, useState } from 'react';

import { DurationUnits } from '@venizia/ignis-helpers/common';
import { Parser, Retry, RetryJitterModes } from '@venizia/ignis-helpers/core';
import { Fallback } from '@venizia/vulcan/board/shared';
import type { IBoardData } from '@venizia/vulcan/board/shared';
import type { TLiveState } from '../common/types.ts';
import { BoardSnapshot } from './snapshot.ts';

/** The JSON of a text, or `undefined` when it is not JSON. */
const toJSON = (opts: { text: string }): unknown => {
  return Fallback.of<unknown, undefined>({
    read: () => {
      return JSON.parse(opts.text);
    },
    orElse: undefined,
  });
};

/** A snapshot the stream pushed: a record with the lists the page reads. */
const isBoardData = (value: unknown): value is IBoardData => {
  return (
    Parser.isPlainRecord(value) &&
    Array.isArray(value['flows']) &&
    Parser.isPlainRecord(value['agents']) &&
    Parser.isPlainRecord(value['decisions'])
  );
};

/** The time, again every minute: what the page says as "5 min ago" moves without an event. */
export const useNow = (): number => {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      return setNow(Date.now());
    }, 60_000);

    return () => {
      return clearInterval(timer);
    };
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

      source.onmessage = (message: MessageEvent<string>) => {
        failures = 0;
        const next = toJSON({ text: message.data });

        if (Parser.isPlainRecord(next) && next['tooLarge'] === true) {
          setState('big');
        } else if (isBoardData(next)) {
          BoardSnapshot.apply({ next });
          setState('on');
        }
      };

      source.onerror = () => {
        source?.close();
        setState('off');

        if (!stopped) {
          failures += 1;
          timer = setTimeout(
            connect,
            Retry.delayOf({
              attempt: failures,
              backoff: {
                initialDelay: { value: 1000, unit: DurationUnits.MILLISECOND },
                jitter: RetryJitterModes.NONE,
              },
            }),
          );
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
