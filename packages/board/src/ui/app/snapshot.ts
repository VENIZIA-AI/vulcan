import type { IBoardData } from '@venizia/vulcan/board/shared';

/** The board data the page draws: the JSON block it was loaded with, then each snapshot the stream pushes. */
export class BoardSnapshot {
  private static data: IBoardData | undefined;
  private static readonly listeners = new Set<() => void>();

  /** The data block of the page, read once. */
  static get(): IBoardData {
    const data: IBoardData =
      BoardSnapshot.data ?? JSON.parse(document.getElementById('board-data')?.textContent ?? '');

    BoardSnapshot.data = data;

    return data;
  }

  /** Takes what a pushed snapshot changes (the title, owner, key, logo and stream stay as the page loaded them), and tells every listener. */
  static apply(opts: { next: IBoardData }): void {
    const { title, owner, key, logo, live } = BoardSnapshot.get();

    BoardSnapshot.data = { ...opts.next, title, owner, key, logo, live };

    for (const listener of BoardSnapshot.listeners) {
      listener();
    }
  }

  static subscribe(listener: () => void): () => void {
    BoardSnapshot.listeners.add(listener);

    return () => {
      return BoardSnapshot.listeners.delete(listener);
    };
  }
}
