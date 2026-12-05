import { describe, expect, test } from 'bun:test';
import { ReleasePinGuard } from '../pin-guard.ts';

const manifest = (spec?: string): string =>
  `${JSON.stringify(
    { name: 'x', devDependencies: spec === undefined ? {} : { '@venizia/vulcan-guard': spec } },
    null,
    2,
  )}\n`;

const PINNED = manifest('npm:@venizia/vulcan@0.5.0-17');

describe('ReleasePinGuard', () => {
  test('reads the pin and rewrites only the alias version', () => {
    expect(ReleasePinGuard.pinOf({ text: PINNED })).toBe('0.5.0-17');
    expect(ReleasePinGuard.pinOf({ text: manifest() })).toBeUndefined();
    expect(ReleasePinGuard.repin({ text: PINNED, version: '0.5.0-18' })).toBe(
      manifest('npm:@venizia/vulcan@0.5.0-18'),
    );
  });

  test('a version that is not on npm, or is newer than packages/cli, is refused with its reason', () => {
    const base = { text: PINNED, current: '0.5.0-18' };

    expect(
      ReleasePinGuard.problemOf({ ...base, version: '0.5.0-18', isPublished: true }),
    ).toBeUndefined();
    expect(
      ReleasePinGuard.problemOf({ ...base, version: '0.5.0-17', isPublished: false }),
    ).toContain('is not on npm');
    expect(
      ReleasePinGuard.problemOf({ ...base, version: '0.5.0-19', isPublished: true }),
    ).toContain('newer than packages/cli');
    expect(
      ReleasePinGuard.problemOf({
        text: manifest(),
        version: '0.5.0-17',
        current: '0.5.0-18',
        isPublished: true,
      }),
    ).toContain('has no devDependency');
  });

  test('this repository pins a release that is not newer than packages/cli', async () => {
    const root = await Bun.file(`${import.meta.dir}/../../../package.json`).text();
    const cli: { version: string } = await Bun.file(
      `${import.meta.dir}/../../../packages/cli/package.json`,
    ).json();
    const pin = ReleasePinGuard.pinOf({ text: root });

    if (pin !== undefined) {
      expect(Bun.semver.order(pin, cli.version)).toBeLessThanOrEqual(0);
    }
  });
});
