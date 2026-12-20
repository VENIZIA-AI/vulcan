import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardPageBuild } from '../../page/build.ts';
import { BoardPage } from '../../page/page.ts';
import { BoardTestPage } from '../board-page.helper.ts';
import { sampleData } from '../sample-data.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => {
  return BrowserPage.close();
});

describe.skipIf(!hasBrowser)('the board page built from components, in a real browser', () => {
  let template = '';

  beforeAll(async () => {
    const built = await BoardPageBuild.build();

    template = built;
  }, 120_000);

  test('it shows the title from the data block, as text, with no script error', async () => {
    const hostile = '</script><script>window.__ran=1</script><b>x</b>';
    const html = BoardTestPage.withErrors({
      page: BoardPage.render({ data: { ...sampleData(), title: hostile }, template }),
    });
    const raw = await BrowserPage.measure<string>({
      html,
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        return JSON.stringify({
          title: document.getElementById('boardTitle').textContent,
          ran: window.__ran === 1,
          bold: document.querySelectorAll('#boardTitle b').length,
          errors: window.__errs,
        });
      })()`,
    });
    const seen: { title: string; ran: boolean; bold: number; errors: string[] } = JSON.parse(raw);

    expect(seen.title).toBe(hostile);
    expect(seen.ran).toBe(false);
    expect(seen.bold).toBe(0);
    expect(seen.errors).toEqual([]);
  });
});
