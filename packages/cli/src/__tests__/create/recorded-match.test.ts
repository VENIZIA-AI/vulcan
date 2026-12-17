import { describe, expect, test } from 'bun:test';
import { RecordedMatch } from '../../create/recorded-match.ts';

const HINT = 'say which with --preset <name|file:path>';

const refusal = (opts: { specs: string[]; matching: string[] }) => {
  return RecordedMatch.only({
    matching: new Map(
      opts.matching.map((spec) => {
        return [spec, spec];
      }),
    ),
    recorded: opts.specs.map((spec) => {
      return { spec, side: 'backend', summary: 's' };
    }),
    none: 'none fits',
    many: 'more than one fits',
  });
};

describe('RecordedMatch.only', () => {
  test('the one match is the spec', () => {
    expect(refusal({ specs: ['a', 'b'], matching: ['b'] })).toEqual({ ok: true, spec: 'b' });
  });

  test('no match names what the config records', () => {
    expect(refusal({ specs: [], matching: [] })).toEqual({
      ok: false,
      error: `none fits (the config records no preset) - ${HINT}`,
    });
  });

  test('several matches name every recorded spec', () => {
    expect(refusal({ specs: ['a', 'b'], matching: ['a', 'b'] })).toEqual({
      ok: false,
      error: `more than one fits (recorded: a, b) - ${HINT}`,
    });
  });
});
