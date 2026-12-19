import { describe, expect, test } from 'bun:test';
import { ProjectLayout } from '../../common/index.ts';

describe('ProjectLayout.styleSpecOf: the tag follows the release line of the CLI', () => {
  test.each(['0.5.1-6', '0.5.1-0', '1.0.0-3'])(
    'the prerelease %s asks for the next tag',
    (version) => {
      expect(ProjectLayout.styleSpecOf({ version })).toBe('@venizia/dev-configs@next');
    },
  );

  test.each(['0.5.1', '0.5.0', '1.0.0'])('the stable %s asks for the bare name', (version) => {
    expect(ProjectLayout.styleSpecOf({ version })).toBe('@venizia/dev-configs');
  });
});
