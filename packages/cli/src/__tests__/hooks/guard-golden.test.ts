import { describe, expect, test } from 'bun:test';
import golden from '../fixtures/guard-golden.json';
import { GUARD_CORPUS } from '../helpers/guard-corpus.helper.ts';

const ANSWERS: Record<string, string> = golden.answers;

// The three scripts that made these answers are gone: `guard-bin.test.ts` holds the one guard process to them, byte for byte.
describe('the golden answers of the three guard scripts the one guard process replaced', () => {
  test('the golden file says which commit made it', () => {
    expect(golden.source).toMatch(/^[0-9a-f]{40}$/);
  });

  test('the corpus and the golden file name the same cases', () => {
    expect(Object.keys(ANSWERS).sort()).toEqual(
      GUARD_CORPUS.map((item) => {
        return item.name;
      }).sort(),
    );
  });
});
