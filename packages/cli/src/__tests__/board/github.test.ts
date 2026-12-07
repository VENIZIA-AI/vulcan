import { describe, expect, test } from 'bun:test';
import { BoardGithub } from '../../board/github.ts';

describe('BoardGithub.flowOf', () => {
  test('a pull request names its flow by a Flow line or by its branch', () => {
    expect(BoardGithub.flowOf({ body: 'Flow: VULZ-ACME-3', branch: 'main' })).toBe('VULZ-ACME-3');
    expect(BoardGithub.flowOf({ body: '', branch: 'fix/VULZ-ACME-4-x' })).toBe('VULZ-ACME-4');
  });
});
