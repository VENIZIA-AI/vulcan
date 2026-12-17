import { describe, expect, test } from 'bun:test';
import { ChartShape } from '../../visualize/chart-shape.ts';
import { renderSpec } from './render.helper.ts';
import { fullSpec } from './spec.fixture.ts';

const htmlOf = (charts: Record<string, unknown>[], numbers?: Record<string, unknown>[]): string => {
  const result = renderSpec({
    ...fullSpec(),
    findings: { charts, ...(numbers ? { numbers } : {}) },
  });

  if (!result.ok) {
    throw new Error(result.problems.join('; '));
  }

  return result.page.html;
};

const problemsOf = (charts: Record<string, unknown>[]): string => {
  const result = renderSpec({ ...fullSpec(), findings: { charts } });

  return result.ok ? '' : result.problems.join('\n');
};

describe('the form of a chart is chosen from its data', () => {
  test('labels that name a moment are time; names and ages are not', () => {
    expect(ChartShape.isTime({ labels: ['2026-01', '2026-02', '2026-03'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['Jan', 'Feb', 'March'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['W1', 'W2', 'W3'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['Q1', 'Q2'] })).toBe(false);
    expect(ChartShape.isTime({ labels: ['plan', 'ship', 'review'] })).toBe(false);
    expect(ChartShape.isOrdered({ labels: ['<10', '10-19', '20+'] })).toBe(true);
    expect(ChartShape.isOrdered({ labels: ['alpha', 'beta'] })).toBe(false);
  });

  test('few numbers are a stat line, a time axis is a line, names are ranked bars', () => {
    expect(ChartShape.barForm({ labels: ['a', 'b', 'c'] })).toBe('stats');
    expect(ChartShape.barForm({ labels: ['2026-01', '2026-02', '2026-03'] })).toBe('line');
    expect(ChartShape.barForm({ labels: ['a', 'b', 'c', 'd'] })).toBe('bars');
  });

  test('ranked bars are sorted largest first unless the labels are ordered', () => {
    const rows = [
      { label: 'a', value: 1 },
      { label: 'b', value: 3 },
    ];

    expect(
      ChartShape.ranked({ rows, isOrdered: false }).map((row) => {
        return row.label;
      }),
    ).toEqual(['b', 'a']);
    expect(
      ChartShape.ranked({ rows, isOrdered: true }).map((row) => {
        return row.label;
      }),
    ).toEqual(['a', 'b']);
  });

  test('parts up to five are one segmented bar, more are ranked, and the tail folds into Other', () => {
    expect(ChartShape.partsForm({ count: 5 })).toBe('segmented');
    expect(ChartShape.partsForm({ count: 6 })).toBe('ranked');

    const rows = Array.from({ length: 10 }, (_, n) => {
      return { label: `p${n}`, value: 10 - n };
    });
    const folded = ChartShape.foldRows({ rows, other: 'Other' });

    expect(folded).toHaveLength(8);
    expect(folded.at(-1)).toEqual({ label: 'Other', value: 3 + 2 + 1 });
  });

  test('series past the fifth are added up into Other', () => {
    const series = Array.from({ length: 7 }, (_, n) => {
      return { name: `s${n}`, values: [1, 2] };
    });
    const folded = ChartShape.foldSeries({ series, other: 'Other' });

    expect(folded).toHaveLength(6);
    expect(folded.at(-1)).toEqual({ name: 'Other', values: [2, 4], isOther: true });
  });

  test('a list of more than 8 short items is columned', () => {
    expect(
      ChartShape.isColumned({
        items: Array.from({ length: 9 }, () => {
          return 'short';
        }),
      }),
    ).toBe(true);
    expect(
      ChartShape.isColumned({
        items: Array.from({ length: 8 }, () => {
          return 'short';
        }),
      }),
    ).toBe(false);
    expect(
      ChartShape.isColumned({
        items: Array.from({ length: 9 }, () => {
          return 'x'.repeat(41);
        }),
      }),
    ).toBe(false);
  });
});

describe('time is detected only from labels that name a moment', () => {
  test('whole month names, weeks, quarters and a run of plausible years are time', () => {
    expect(ChartShape.isTime({ labels: ['Q3 2026', 'Q4 2026', 'Q1 2027'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['2026-W44', '2026-W45', '2026-W46'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['2024', '2025', '2026'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['Tháng 9', 'Tháng 10', 'Tháng 11'] })).toBe(true);
    expect(ChartShape.isTime({ labels: ['Sept', 'October', 'Nov'] })).toBe(true);
  });

  test('words that begin like a month, and round numbers, are not', () => {
    expect(ChartShape.isTime({ labels: ['Marketing', 'Junior', 'Decline'] })).toBe(false);
    expect(ChartShape.isTime({ labels: ['1000', '2000', '5000'] })).toBe(false);
    expect(ChartShape.isTime({ labels: ['2025', '2026', 'Mar'] })).toBe(false);
    expect(ChartShape.isTime({ labels: ['1000', '2024', '2025'] })).toBe(false);
  });
});

describe('charts sit two to a row without leaving an empty cell', () => {
  test('a table is a row of its own, and a chart left alone takes the whole row', () => {
    expect(ChartShape.wideRows({ isTable: [false, false, false, false, false, true] })).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(ChartShape.wideRows({ isTable: [false, false] })).toEqual([false, false]);
    expect(ChartShape.wideRows({ isTable: [false] })).toEqual([true]);
    expect(ChartShape.wideRows({ isTable: [false, true, false, false, false] })).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });
});

describe('what each chart is drawn as', () => {
  test('a bar of three values is a stat line; a bar over months is a line; names are bars, largest first', () => {
    const stats = htmlOf([
      { type: 'bar', title: 'Few', labels: ['a', 'b', 'c'], values: [3, 2, 1] },
    ]);

    expect(stats).toContain('<ul class="stats"><li><b>3</b><span>a</span></li>');

    const line = htmlOf([
      {
        type: 'bar',
        title: 'Growth',
        labels: ['2026-01', '2026-02', '2026-03'],
        values: [1, 2, 3],
      },
    ]);

    expect(line).toContain('stroke-linejoin="round"');

    const bars = htmlOf([
      { type: 'bar', title: 'Rank', labels: ['a', 'b', 'c', 'd'], values: [1, 4, 2, 3] },
    ]);

    expect(bars.indexOf('>b<')).toBeLessThan(bars.indexOf('>a<'));
  });

  test('a negative value draws diverging bars around a zero line', () => {
    const html = htmlOf([
      { type: 'bar', title: 'Delta', labels: ['a', 'b', 'c', 'd'], values: [3, -2, 1, -1] },
    ]);

    expect(html).toContain('fill="var(--s2)"');
    expect(html).toContain('class="cgrid"');
  });

  test('a donut is a segmented bar up to five parts, ranked bars beyond, with a table view', () => {
    const parts = (count: number) => {
      return Array.from({ length: count }, (_, n) => {
        return { label: `p${n}`, value: n + 1 };
      });
    };

    const few = htmlOf([{ type: 'donut', title: 'Split', parts: parts(4) }]);

    expect(few).toContain('class="seg-svg"');
    expect(few).not.toContain('donut-svg');
    expect(few).toContain('<ul class="clegend">');

    const many = htmlOf([{ type: 'donut', title: 'Split', parts: parts(10) }]);

    expect(many).not.toContain('class="seg-svg"');
    expect(many).toContain('>Other<');
    expect(many.match(/<details class="tv">/g)).toHaveLength(1);
  });

  test('a line with an emphasis series takes the accent for it and gray for the rest', () => {
    const html = htmlOf([
      {
        type: 'line',
        title: 'Lines',
        labels: ['a', 'b', 'c'],
        series: [
          { name: 'one', values: [1, 2, 3] },
          { name: 'two', values: [3, 2, 1] },
        ],
        emphasis: 'one',
      },
    ]);

    expect(html).toContain('stroke="var(--accent)"');
    expect(html).toContain('stroke="var(--muted)"');
    expect(
      problemsOf([
        {
          type: 'line',
          title: 'Lines',
          labels: ['a', 'b', 'c'],
          series: [{ name: 'one', values: [1, 2, 3] }],
          emphasis: 'nope',
        },
      ]),
    ).toContain('emphasis');
  });

  test('six parts are ranked bars, each part keeps a distinct colour in a segmented bar of five', () => {
    const parts = (count: number) => {
      return Array.from({ length: count }, (_, n) => {
        return { label: `p${n}`, value: n + 1 };
      });
    };

    const five = htmlOf([{ type: 'donut', title: 'Split', parts: parts(5) }]);
    const six = htmlOf([{ type: 'donut', title: 'Split', parts: parts(6) }]);

    expect(five).toContain('data-s="5"');
    expect(six).not.toContain('class="seg-svg"');
  });

  test('ranked bars fold a tail beyond seven into Other, and a real part named Other takes it', () => {
    const labels = Array.from({ length: 10 }, (_, n) => {
      return `name ${n}`;
    });
    const values = labels.map((_, n) => {
      return 10 - n;
    });
    const folded = htmlOf([{ type: 'bar', title: 'Many', labels, values }]);

    expect(folded.match(/<g><title>/g)?.filter(Boolean).length).toBeGreaterThan(0);
    expect(folded).toContain('>Other<');
    expect(
      ChartShape.foldRows({
        rows: [
          ...labels.slice(0, 9).map((label, n) => {
            return { label, value: 20 - n };
          }),
          { label: 'Other', value: 1 },
        ].sort((a, b) => {
          return b.value - a.value;
        }),
        other: 'Other',
      })
        .map((row) => {
          return row.label;
        })
        .filter((label) => {
          return label === 'Other';
        }),
    ).toHaveLength(1);
  });

  test('a meter over its limit is full, takes the warning tone and reads the true figure', () => {
    const html = htmlOf([
      { type: 'meter', title: 'Quota', rows: [{ label: 'Disk', value: 150, of: 100 }] },
    ]);

    expect(html).toContain('aria-label="Disk: 150%"');
    expect(html).toContain('<rect class="t-warn" x="0" width="100.00"');
  });

  test('a trend has a text alternative: rising, falling or flat', () => {
    const trend = (values: number[]) => {
      return htmlOf(
        [{ type: 'bar', title: 'B', labels: ['a', 'b', 'c', 'd'], values: [1, 2, 3, 4] }],
        [{ value: '1', label: 'x', trend: values }],
      );
    };

    expect(trend([1, 2, 3])).toContain('aria-label="rising"');
    expect(trend([3, 2, 1])).toContain('aria-label="falling"');
    expect(trend([2, 3, 2])).toContain('aria-label="flat"');
  });

  test('too many points say that a table is the answer', () => {
    const labels = Array.from({ length: 13 }, (_, n) => {
      return `l${n}`;
    });

    expect(
      problemsOf([
        {
          type: 'bar',
          title: 'B',
          labels,
          values: labels.map(() => {
            return 1;
          }),
        },
      ]),
    ).toContain('is a table');
  });

  test('a stack draws one bar per group, folds the series past five, and names them in a legend', () => {
    const series = Array.from({ length: 7 }, (_, n) => {
      return { name: `s${n}`, values: [1, 2, 3] };
    });
    const html = htmlOf([{ type: 'stack', title: 'Mix', groups: ['x', 'y', 'z'], series }]);

    expect(html).toContain('<figure class="chart stack');
    expect(html).toContain('<ul class="clegend row">');
    expect(html).toContain('<span>Other</span>');
    expect(html).toContain('<details class="tv">');
    expect(
      problemsOf([
        {
          type: 'stack',
          title: 'Mix',
          groups: ['x', 'y'],
          series: [
            { name: 'a', values: [1, 2, 3] },
            { name: 'b', values: [1, 2] },
          ],
        },
      ]),
    ).toContain('3 values for 2 groups');
  });

  test('line labels at the end of lines that end close together are at least 18 px apart', () => {
    const html = htmlOf([
      {
        type: 'line',
        title: 'Close',
        labels: ['a', 'b', 'c'],
        series: [
          { name: 'one', values: [1, 2, 3] },
          { name: 'two', values: [1, 2, 3.1] },
          { name: 'three', values: [1, 2, 3.2] },
        ],
      },
    ]);
    const ys = [...html.matchAll(/<text x="[\d.]+" y="([\d.]+)" class="cv">(?:one|two|three)</g)]
      .map((match) => {
        return Number(match[1]);
      })
      .sort((a, b) => {
        return a - b;
      });

    expect(ys).toHaveLength(3);
    expect(
      Math.min(
        ...ys.slice(1).map((y, at) => {
          return y - (ys[at] ?? 0);
        }),
      ),
    ).toBeGreaterThanOrEqual(17.9);
  });

  test('stack totals are printed only when they differ', () => {
    const stack = (values: number[][]) => {
      return htmlOf([
        {
          type: 'stack',
          title: 'Mix',
          groups: ['x', 'y'],
          series: [
            { name: 'a', values: values[0] },
            { name: 'b', values: values[1] },
          ],
        },
      ]);
    };

    expect(
      stack([
        [60, 70],
        [40, 30],
      ]).match(/class="cv">100</g),
    ).toBeNull();
    expect(
      stack([
        [60, 70],
        [40, 40],
      ]).match(/class="cv">/g),
    ).toHaveLength(2);
  });

  test('a meter list gives each row a name, a bar and a figure against its limit', () => {
    const html = htmlOf([
      {
        type: 'meter',
        title: 'Quota',
        rows: [
          { label: 'Disk', value: 30, of: 100, unit: ' GB' },
          { label: 'Seats', value: 4, of: 5 },
        ],
      },
    ]);

    expect(html).toContain('<ul class="meters">');
    expect(html).toContain('<b>30 / 100 GB</b>');
    expect(html).toContain('width="80.00"');
  });

  test('a table right-aligns a column of numbers and refuses a ragged row', () => {
    const html = htmlOf([
      {
        type: 'table',
        title: 'Exact',
        columns: ['Name', 'Count'],
        rows: [
          ['alpha', '12'],
          ['beta', '1,234'],
        ],
      },
    ]);

    expect(html).toContain('<th class="r">Count</th>');
    expect(html).toContain('<td class="r">1,234</td>');
    expect(html).toContain('<td>alpha</td>');
    expect(
      problemsOf([{ type: 'table', title: 'T', columns: ['a', 'b'], rows: [['1']] }]),
    ).toContain('row 1 has 1 cells for 2 columns');
  });

  test('a number with a trend carries a small line beside its figure', () => {
    const html = htmlOf(
      [{ type: 'bar', title: 'B', labels: ['a', 'b', 'c', 'd'], values: [1, 2, 3, 4] }],
      [{ value: '42', label: 'things', trend: [1, 3, 2, 5] }],
    );

    expect(html).toContain('<span class="n">42<svg class="spark"');
  });

  test('every chart text is escaped', () => {
    const hostile = '<img src=x onerror=alert(1)>';
    const html = htmlOf([
      { type: 'table', title: hostile, columns: [hostile, 'b'], rows: [[hostile, hostile]] },
      { type: 'meter', title: hostile, rows: [{ label: hostile, value: 1, of: 2, unit: '<b>' }] },
      {
        type: 'stack',
        title: hostile,
        groups: [hostile, 'y'],
        series: [
          { name: hostile, values: [1, 2] },
          { name: 'b', values: [1, 2] },
        ],
      },
    ]);

    expect(html).not.toContain('<img');
  });
});

describe('a list of more than eight short items is in two columns', () => {
  test('a ul block gets the cols class, a short one does not', () => {
    const many = Array.from({ length: 9 }, (_, n) => {
      return `item ${n}`;
    });
    const result = renderSpec({
      ...fullSpec(),
      sections: [
        {
          title: 'T',
          blocks: [
            { type: 'ul', items: many },
            { type: 'ol', items: ['a', 'b'] },
          ],
        },
      ],
    });

    expect(result.ok && result.page.html).toContain('<ul class="cols">');
    expect(result.ok && result.page.html).toContain('<ol><li>a</li>');
  });
});
