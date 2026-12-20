import { describe, expect, test } from 'bun:test';
import { BoardAttention } from '../../ui/state/attention.ts';
import type { INeedRow } from '../../ui/state/lists.ts';

const need = (id: string, risk?: INeedRow['risk']): INeedRow => {
  return {
    id,
    flow: 'F-1',
    agent: 'Ana',
    text: id,
    since: '2026-11-03T10:00:00.000Z',
    ...(risk === undefined ? {} : { risk }),
  };
};

describe('what the tab says about the needs of the owner', () => {
  test('the title carries the count while something needs the owner, and is plain with nothing', () => {
    expect(BoardAttention.titleOf({ title: 'Acme board', count: 3 })).toBe('[! 3] Acme board');
    expect(BoardAttention.titleOf({ title: 'Acme board', count: 0 })).toBe('Acme board');
  });

  test('the worst state: red or blocked is stuck, any other need is asked, none is calm', () => {
    expect(BoardAttention.worstOf({ needs: [] })).toBe('calm');
    expect(BoardAttention.worstOf({ needs: [need('a')] })).toBe('asked');
    expect(BoardAttention.worstOf({ needs: [need('a'), need('b', 'stale')] })).toBe('asked');
    expect(BoardAttention.worstOf({ needs: [need('a'), need('b', 'red')] })).toBe('stuck');
    expect(BoardAttention.worstOf({ needs: [need('b', 'blocked')] })).toBe('stuck');
  });

  test('the icon is a round svg of the colour of the state, three different ones', () => {
    const colours = BoardAttention.coloursOf({
      read: (token) => {
        return `color-of(${token})`;
      },
    });
    const icons = (['calm', 'asked', 'stuck'] as const).map((worst) => {
      return decodeURIComponent(BoardAttention.iconOf({ worst, colours }));
    });

    expect(icons[0]).toContain('fill="color-of(--ok)"');
    expect(icons[1]).toContain('fill="color-of(--wait)"');
    expect(icons[2]).toContain('fill="color-of(--fail)"');

    expect(new Set(icons).size).toBe(3);

    for (const icon of icons) {
      expect(icon).toStartWith('data:image/svg+xml,<svg');
      expect(icon).toContain('<circle');
    }
  });

  test('only a need that was not seen before is new', () => {
    const seen = new Set(['a', 'b']);

    expect(
      BoardAttention.freshOf({ needs: [need('a'), need('b'), need('c')], seen }).map((one) => {
        return one.id;
      }),
    ).toEqual(['c']);
    expect(BoardAttention.freshOf({ needs: [need('a')], seen })).toEqual([]);
  });
});
