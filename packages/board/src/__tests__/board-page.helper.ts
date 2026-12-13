import type { IBoardData } from '../../../cli/src/board/common/index.ts';
import { BoardPage } from '../page/page.ts';

/** Collects what the page throws or rejects, before the page's own scripts run. */
const ERROR_HOOK =
  '<script>window.__errs=[];addEventListener("error",(e)=>__errs.push(e.message));addEventListener("unhandledrejection",(e)=>__errs.push(String(e.reason)))</script>';

/** How the browser tests open the shipped board page and wait for it. */
export class BoardTestPage {
  /**
   * An expression that waits until the page has drawn its work list: the application starts after the page loads, and
   * the rows arrive from ra-core after the first render. It ends early with no list, so the test fails on its own words.
   */
  static readonly READY = `await (async () => {
    for (let i = 0; i < 200 && !document.querySelector('#list tbody tr.row, #list .empty'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  })();`;

  /** An expression that lets clicks and keys land: React renders, then ra-core answers the list again. */
  static readonly SETTLE = 'await new Promise((resolve) => setTimeout(resolve, 120));';

  /** The page with `data`, the error hook before its scripts. */
  static html(opts: { data: IBoardData; template?: string }): string {
    return BoardTestPage.withErrors({ page: BoardPage.render(opts) });
  }

  /** The page of {@link BoardTestPage.html}, with the storage of earlier pages emptied before the page's scripts read it. */
  static fresh(opts: { data: IBoardData; template?: string }): string {
    return BoardTestPage.html(opts).replace(
      '<script type="application/json"',
      '<script>localStorage.clear()</script><script type="application/json"',
    );
  }

  /** The error hook put before the data block, so it runs before the module script. */
  static withErrors(opts: { page: string }): string {
    return opts.page.replace(
      '<script type="application/json"',
      `${ERROR_HOOK}<script type="application/json"`,
    );
  }
}
