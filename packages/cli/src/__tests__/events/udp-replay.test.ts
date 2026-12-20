import { describe, expect, test } from 'bun:test';
import { UdpConstants } from '../../transports/constants.ts';
import { UdpReplayWindow } from '../../transports/udp-replay.ts';

const TOP = UdpConstants.COUNTER_LIMIT - 1;

const windowOf = (...counters: number[]): UdpReplayWindow => {
  const window = new UdpReplayWindow();

  for (const counter of counters) {
    window.mark({ counter });
  }

  return window;
};

const fresh = (window: UdpReplayWindow, counter: number): boolean => {
  return window.isFresh({ counter });
};

const range = (from: number, to: number): number[] => {
  return Array.from({ length: to - from + 1 }, (_, at) => {
    return from + at;
  });
};

/** The rule with nothing saved: every counter marked, and the highest of them. */
class ReplayModel {
  private readonly seen = new Set<number>();
  highest = 0;

  isFresh(counter: number): boolean {
    return (
      counter >= 0 &&
      counter <= TOP &&
      !this.seen.has(counter) &&
      (this.seen.size === 0 || this.highest - counter <= 1023)
    );
  }

  mark(counter: number): void {
    if (this.isFresh(counter)) {
      this.seen.add(counter);
      this.highest = Math.max(this.highest, counter);
    }
  }
}

/** mulberry32: the same numbers for the same seed. */
const randomOf = (seed: number): ((below: number) => number) => {
  let state = seed;

  return (below) => {
    state = (state + 0x6d2b79f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * below);
  };
};

describe('the replay window of a udp session', () => {
  test('counter 0 is fresh at first, and dropped once marked', () => {
    const window = new UdpReplayWindow();

    expect(fresh(window, 0)).toBe(true);
    window.mark({ counter: 0 });
    expect(fresh(window, 0)).toBe(false);
    expect(fresh(window, 1)).toBe(true);
  });

  test('the check changes nothing, so a forged datagram does not move the window', () => {
    const window = windowOf(10);

    expect(fresh(window, 5000)).toBe(true);
    expect(fresh(window, 5000)).toBe(true);
    expect(fresh(window, 9)).toBe(true);
    expect(fresh(window, 10)).toBe(false);
  });

  test('out of order inside the window: each counter once', () => {
    const window = windowOf(5, 2, 9, 3);

    expect(
      [2, 3, 5, 9].map((counter) => {
        return fresh(window, counter);
      }),
    ).toEqual([false, false, false, false]);
    expect(
      [0, 1, 4, 6, 7, 8, 10].every((counter) => {
        return fresh(window, counter);
      }),
    ).toBe(true);
  });

  test('1023 below the highest still comes, 1024 below does not', () => {
    const window = windowOf(5000);

    expect(fresh(window, 5000 - 1023)).toBe(true);
    expect(fresh(window, 5000 - 1024)).toBe(false);
    window.mark({ counter: 5000 - 1023 });
    expect(fresh(window, 5000 - 1023)).toBe(false);
  });

  test('marking a counter that is too old changes nothing', () => {
    const window = windowOf(5000, 5000 - 1024);

    expect(fresh(window, 5000)).toBe(false);
    // 5000 has the same place in the bitmap as the counter 1024 below it.
    expect(
      range(3977, 4999).every((counter) => {
        return fresh(window, counter);
      }),
    ).toBe(true);
  });

  test('a step forward forgets what was at the places it takes', () => {
    const window = windowOf(...range(0, 1023), 1500);

    expect(
      range(1024, 1499).every((counter) => {
        return fresh(window, counter);
      }),
    ).toBe(true);
    expect(fresh(window, 1500)).toBe(false);
    expect(fresh(window, 476)).toBe(false);
    expect(
      range(477, 1023).some((counter) => {
        return fresh(window, counter);
      }),
    ).toBe(false);
  });

  test.each([1024, 1025, 5 * 1024, 1_000_000_007])('a jump of %d resets the window', (jump) => {
    const window = windowOf(...range(0, 5), 5 + jump);

    expect(fresh(window, 5 + jump)).toBe(false);
    expect(fresh(window, 5)).toBe(false);
    expect(
      range(5 + jump - 1023, 4 + jump).every((counter) => {
        return fresh(window, counter);
      }),
    ).toBe(true);
  });

  test('the counters up to 2^32 - 1', () => {
    const window = windowOf(0, TOP - 1023, TOP);

    expect(fresh(window, TOP)).toBe(false);
    expect(fresh(window, TOP - 1023)).toBe(false);
    expect(fresh(window, TOP - 1022)).toBe(true);
    expect(fresh(window, TOP - 1)).toBe(true);
    expect(fresh(window, TOP - 1024)).toBe(false);
    expect(fresh(window, 0)).toBe(false);
  });

  test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, UdpConstants.COUNTER_LIMIT])(
    '%p is no counter: never fresh, and marking it changes nothing',
    (counter) => {
      const window = windowOf(3);

      expect(fresh(window, counter)).toBe(false);
      window.mark({ counter });
      expect(fresh(window, 3)).toBe(false);
      expect(fresh(window, 2)).toBe(true);
    },
  );

  test.each([
    { seed: 1, start: 0 },
    { seed: 2, start: 100_000 },
    { seed: 3, start: TOP - 20_000 },
    { seed: 4, start: TOP },
  ])('agrees with a Set of the counters seen (seed $seed)', ({ seed, start }) => {
    const random = randomOf(seed);
    const window = new UdpReplayWindow();
    const model = new ReplayModel();
    const differ: { step: number; counter: number }[] = [];

    model.mark(start);
    window.mark({ counter: start });

    for (let step = 0; step < 20_000; step += 1) {
      const { highest } = model;
      const roll = random(100);
      let counter = highest - random(1100);

      if (roll < 30) {
        counter = highest + random(40);
      } else if (roll < 34) {
        counter = highest + 1000 + random(50);
      } else if (roll < 40) {
        counter = highest - 1022 - random(4);
      } else if (roll === 40) {
        counter = highest + random(100_000);
      }

      if (fresh(window, counter) !== model.isFresh(counter)) {
        differ.push({ step, counter });
      }

      // The rest stand for datagrams whose tag did not verify.
      if (random(10) < 8) {
        model.mark(counter);
        window.mark({ counter });
      }
    }

    expect(differ).toEqual([]);
  });
});
