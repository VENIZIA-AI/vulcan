import { describe, expect, test } from 'bun:test';
import { ReleasePinGuard } from '../pin-guard.ts';

const manifest = (spec?: string): string =>
  `${JSON.stringify(
    { name: 'x', devDependencies: spec === undefined ? {} : { '@venizia/vulcan': spec } },
    null,
    2,
  )}\n`;

const PINNED = manifest('0.5.0-17');

describe('ReleasePinGuard', () => {
  test('reads the pin and rewrites only the dependency version', () => {
    expect(ReleasePinGuard.pinOf({ text: PINNED })).toBe('0.5.0-17');
    expect(ReleasePinGuard.pinOf({ text: manifest() })).toBeUndefined();
    expect(ReleasePinGuard.pinOf({ text: manifest('^0.5.0-17') })).toBeUndefined();
    expect(ReleasePinGuard.repin({ text: PINNED, version: '0.5.0-18' })).toBe(manifest('0.5.0-18'));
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
    ).toContain('no exact devDependency');
  });

  test('a version older than the current pin is refused', () => {
    expect(
      ReleasePinGuard.problemOf({
        text: PINNED,
        version: '0.4.10',
        current: '0.5.0-18',
        isPublished: true,
      }),
    ).toContain('pin only moves forward');
  });

  test('a version that is not exact is refused', () => {
    const base = { text: PINNED, current: '0.5.0-18', isPublished: true };

    for (const version of ['0.5', 'next', 'latest', '^0.5.0-17']) {
      expect(ReleasePinGuard.problemOf({ ...base, version })).toContain('not an exact version');
    }
  });

  test('this repository pins an exact release that is not newer than packages/cli, and its lock holds that release', async () => {
    const guard = `${import.meta.dir}/../../../.agents/guard`;
    const pin = ReleasePinGuard.pinOf({ text: await Bun.file(`${guard}/package.json`).text() });
    const cli: { version: string } = await Bun.file(
      `${import.meta.dir}/../../../packages/cli/package.json`,
    ).json();
    const lock = await Bun.file(`${guard}/bun.lock`).text();

    expect(pin).toBeDefined();
    expect(Bun.semver.order(pin ?? '', cli.version)).toBeLessThanOrEqual(0);
    expect(lock).toContain(`"@venizia/vulcan@${pin}"`);
    expect(lock).not.toContain('@workspace:');
  });
});
