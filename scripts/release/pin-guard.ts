/**
 * Moves the released VULCAN this repository runs its hooks from (the root devDependency `@venizia/vulcan-guard`, an alias of
 * `@venizia/vulcan`; see `agent.hooksPackage`). Never silent: it prints the old and the new version, and refuses a version that is
 * not on npm or is newer than the version in `packages/cli`. Nothing bumps it in CI: run it by hand after each release.
 *
 *   bun scripts/release/pin-guard.ts --version <version>
 */
import { join } from 'node:path';

const ALIAS = '@venizia/vulcan-guard';
const TARGET = 'npm:@venizia/vulcan@';

export class ReleasePinGuard {
  /** The version the alias pins in the root `package.json` text, or `undefined` when it has none. */
  static pinOf(opts: { text: string }): string | undefined {
    const manifest: { devDependencies?: Record<string, string> } = JSON.parse(opts.text);
    const spec = manifest.devDependencies?.[ALIAS];

    return spec?.startsWith(TARGET) === true ? spec.slice(TARGET.length) : undefined;
  }

  /** Why the pin cannot move to `version`, or `undefined` when it can. */
  static problemOf(opts: {
    text: string;
    version: string;
    current: string;
    isPublished: boolean;
  }): string | undefined {
    if (ReleasePinGuard.pinOf({ text: opts.text }) === undefined) {
      return `the root package.json has no devDependency "${ALIAS}": "${TARGET}<version>"`;
    }

    if (!opts.isPublished) {
      return `@venizia/vulcan@${opts.version} is not on npm`;
    }

    return Bun.semver.order(opts.version, opts.current) > 0
      ? `${opts.version} is newer than packages/cli (${opts.current}): pin a release that exists in this repository`
      : undefined;
  }

  /** The `package.json` text with the alias at `version`; the rest of the text is kept as it is. */
  static repin(opts: { text: string; version: string }): string {
    const old = ReleasePinGuard.pinOf({ text: opts.text });

    return opts.text.replace(`"${TARGET}${old}"`, `"${TARGET}${opts.version}"`);
  }
}

const run = (opts: { cmd: string[] }): number =>
  Bun.spawnSync({ cmd: opts.cmd, stdout: 'inherit', stderr: 'inherit' }).exitCode;

if (import.meta.main) {
  const flag = Bun.argv.indexOf('--version');
  const version = flag === -1 ? undefined : Bun.argv[flag + 1];

  if (version === undefined || version.startsWith('-')) {
    console.error('pin-guard: pass --version <version>, a release of @venizia/vulcan on npm');
    process.exit(2);
  }

  const path = join(import.meta.dir, '..', '..', 'package.json');
  const text = await Bun.file(path).text();
  const cli: { version: string } = await Bun.file(
    join(import.meta.dir, '..', '..', 'packages', 'cli', 'package.json'),
  ).json();
  const published = Bun.spawnSync({
    cmd: [process.execPath, 'pm', 'view', `@venizia/vulcan@${version}`, 'version'],
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const problem = ReleasePinGuard.problemOf({
    text,
    version,
    current: cli.version,
    isPublished: published.exitCode === 0 && published.stdout.toString().trim() !== '',
  });

  if (problem !== undefined) {
    console.error(`pin-guard: ${problem}`);
    process.exit(1);
  }

  console.log(`pin-guard: ${ReleasePinGuard.pinOf({ text })} -> ${version}`);
  await Bun.write(path, ReleasePinGuard.repin({ text, version }));

  const code =
    run({ cmd: [process.execPath, 'install'] }) ||
    run({ cmd: [process.execPath, 'node_modules/.bin/vulcan', 'project', 'sync'] });

  process.exit(code);
}
