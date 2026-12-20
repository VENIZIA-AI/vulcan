import { afterAll, describe, expect, test } from 'bun:test';
import { BrowserPage } from '../../../cli/src/__tests__/visualize/browser.helper.ts';
import { BoardTestPage } from './board-page.helper.ts';
import { realDayData } from './real-day.helper.ts';

const hasBrowser = await BrowserPage.available();

afterAll(() => {
  return BrowserPage.close();
});

const HOUR = 60 * 60_000;

/** The busy day with a red pull request, a flow its rules blocked and a flow quiet for five hours. */
const riskyData = () => {
  const data = realDayData();
  const flows = data.flows.filter((flow) => {
    return flow.id !== 'Unsorted';
  });
  const withPr = flows.find((flow) => {
    return flow.id === 'VULZ-ACME-8';
  });
  const pr = withPr?.events.find((event) => {
    return event.ref?.pr;
  });
  const [blocked, stale] = flows.filter((flow) => {
    return flow.id !== withPr?.id && flow.state === 'doing' && flow.events.length > 0;
  });

  if (withPr === undefined || pr === undefined || blocked === undefined || stale === undefined) {
    throw new Error('the real day lost a flow this test needs');
  }

  return {
    ids: { red: withPr.id, blocked: blocked.id, stale: stale.id },
    data: {
      ...data,
      flows: data.flows.map((flow): (typeof data.flows)[number] => {
        if (flow.id === withPr.id) {
          const last = flow.events.at(-1)?.ts ?? pr.ts;

          return {
            ...flow,
            events: [
              ...flow.events,
              {
                ...pr,
                id: 'x-ci',
                action: 'ci',
                status: 'fail',
                ts: new Date(Date.parse(last) + 60_000).toISOString(),
                plumbing: false,
              },
            ],
          };
        }

        if (flow.id === blocked.id) {
          return { ...flow, state: 'waiting', said: undefined };
        }

        if (flow.id === stale.id) {
          return {
            ...flow,
            steps: [{ text: 'finish the last step', done: false }],
            events: flow.events.map((event) => {
              return {
                ...event,
                ts: new Date(Date.parse(event.ts) - 5 * HOUR).toISOString(),
              };
            }),
          };
        }

        return flow;
      }),
    },
  };
};

describe.skipIf(!hasBrowser)('what needs the owner, risks included, in a real browser', () => {
  test('a red pull request, a blocked flow and a quiet flow are listed with their own marker; only a question offers an answer command', async () => {
    const { ids, data } = riskyData();
    const raw = await BrowserPage.measure<string>({
      html: BoardTestPage.fresh({ data }),
      width: 1440,
      dark: false,
      expression: `(async () => {
        ${BoardTestPage.READY}
        const rows = [...document.querySelectorAll('#strip li.sc')].map((row) => ({
          flow: row.dataset.flow,
          cls: String(row.getAttribute('class')),
          mark: row.querySelector('.k').textContent,
          buttons: row.querySelectorAll('.a button').length,
        }));
        return JSON.stringify({
          rows,
          heading: document.getElementById('stripTitle').textContent,
          title: document.title,
          errors: window.__errs,
        });
      })()`,
    });
    const result: {
      rows: { flow: string; cls: string; mark: string; buttons: number }[];
      heading: string;
      title: string;
      errors: string[];
    } = JSON.parse(raw);

    const row = (flow: string) => {
      return result.rows.find((one) => {
        return one.flow === flow;
      });
    };

    expect(result.errors).toEqual([]);

    for (const [flow, word, mark] of [
      [ids.red, 'red', '✕'],
      [ids.blocked, 'blocked', '◌'],
      [ids.stale, 'stale', '…'],
    ] as const) {
      expect(row(flow)?.cls.split(' ')).toContain(word);
      expect(row(flow)?.mark).toBe(mark);
      expect(row(flow)?.buttons).toBe(0);
    }

    const asks = result.rows.filter((one) => {
      return one.cls.includes('ask');
    });

    expect(asks.length).toBeGreaterThan(0);

    for (const ask of asks) {
      expect(ask.buttons).toBe(1);
    }

    expect(result.heading).toMatch(/1 red/);
    expect(result.title).toStartWith(`[! ${result.rows.length}] `);
  }, 30_000);
});
