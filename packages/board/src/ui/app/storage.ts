import { Fallback } from '@venizia/vulcan/board/shared';

/** What the page keeps in the browser, under one prefix per board. A browser that refuses storage just forgets. */
export class BoardStorage {
  static get(opts: { key: string }): string | null {
    return Fallback.of({
      read: () => localStorage.getItem(opts.key),
      orElse: null,
    });
  }

  static set(opts: { key: string; value: string }): void {
    Fallback.of({ read: () => localStorage.setItem(opts.key, opts.value), orElse: undefined });
  }

  static remove(opts: { key: string }): void {
    Fallback.of({ read: () => localStorage.removeItem(opts.key), orElse: undefined });
  }
}
