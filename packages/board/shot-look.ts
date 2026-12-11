import { mkdirSync } from 'node:fs';
import { BrowserPage } from '../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './src/__tests__/board-page.helper.ts';
import { realDayData } from './src/__tests__/real-day.helper.ts';

const OUT = process.argv[2] ?? 'shots-look';

mkdirSync(OUT, { recursive: true });

const DATA_TAG = '<script type="application/json"';
const withRisks = (data: ReturnType<typeof realDayData>) => {
  const flows = data.flows.filter((flow) => flow.id !== 'Unsorted');
  const withPr = flows.find((flow) => flow.id === 'VULZ-ACME-8');
  const pr = withPr?.events.find((event) => event.ref?.pr);
  const others = flows.filter((flow) => flow.id !== withPr?.id && flow.state === 'doing' && flow.events.length > 0);
  const [blocked, stale] = others;

  return {
    ...data,
    flows: data.flows.map((flow) => {
      if (flow.id === withPr?.id && pr) {
        const when = new Date(Date.parse(flow.events.at(-1).ts) + 60_000).toISOString();

        return { ...flow, events: [...flow.events, { ...pr, id: 'x-ci', action: 'ci', status: 'fail', ts: when, summary: 'checks failed', plumbing: false }] };
      }

      if (flow.id === blocked?.id) {
        return { ...flow, state: 'waiting', said: undefined };
      }

      if (flow.id === stale?.id) {
        const back = 5 * 60 * 60 * 1000;

        return {
          ...flow,
          steps: [{ text: 'finish the last step', done: false }],
          events: flow.events.map((event) => ({ ...event, ts: new Date(Date.parse(event.ts) - back).toISOString() })),
        };
      }

      return flow;
    }),
  };
};
/** The sample sends messages to a socket the board cannot name; the preview names it, as a real registry would. */
const named = <T extends { flows: { events: { ref?: unknown }[] }[] }>(data: T): T =>
  JSON.parse(JSON.stringify(data).replaceAll('to:136567.sock', 'to:acme-reviewer'));
const fresh = named(withRisks(realDayData()));
const idle = named(realDayData({ now: Date.now() - 3 * 24 * 60 * 60 * 1000 }));

BrowserPage.shoot = async (opts: { path: string }) => {
  const shot = await BrowserPage['send']({ method: 'Page.captureScreenshot', params: { format: 'png' } });

  await Bun.write(opts.path, Buffer.from(shot.data, 'base64'));
};
await BrowserPage.available();

const page = (data: unknown): string =>
  BoardTestPage.html({ data })
    .replace(DATA_TAG, `<script>localStorage.clear()</script>${DATA_TAG}`)
    .replaceAll('136567.sock', 'acme-reviewer');
const askFlow = fresh.flows.find((flow) => flow.state === 'ask')?.id;

const shoot = async (opts: { name: string; data: unknown; width: number; dark: boolean; vi?: boolean; steps?: string }) => {
  await BrowserPage.measure({
    html: page(opts.data),
    width: opts.width,
    dark: opts.dark,
    expression: `(async () => { ${BoardTestPage.READY}
      ${opts.vi ? "document.getElementById('bLang').click(); " + BoardTestPage.SETTLE : ''}
      ${opts.steps ?? ''}
      await new Promise((r) => setTimeout(r, 200));
      return '1'; })()`,
  });
  await BrowserPage.shoot({ path: `${OUT}/${opts.name}.png` });
};
const openAsk = `document.querySelector('tr.row[data-id="${askFlow}"] .rowbtn').click(); ${BoardTestPage.SETTLE}`;
const openPending = "document.querySelector('#dock .arow .pend .tgl').click(); " + BoardTestPage.SETTLE;

for (const [width, dark, vi, name] of [
  [1440, false, false, '1440-light-en'],
  [1440, true, false, '1440-dark-en'],
  [1440, false, true, '1440-light-vi'],
  [1280, false, false, '1280-light-en'],
  [390, false, false, '390-light-en'],
] as const) {
  await shoot({ name: `needs-${name}`, data: fresh, width, dark, vi });
  await shoot({ name: `detail-${name}`, data: fresh, width, dark, vi, steps: openAsk });
  await shoot({ name: `idle-pending-${name}`, data: idle, width, dark, vi, steps: openPending });
}

await BrowserPage.close();
