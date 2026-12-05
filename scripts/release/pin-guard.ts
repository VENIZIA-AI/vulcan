/**
 * Moves the released VULCAN this repository runs its hooks from: the one exact version `.agents/guard/package.json` depends on
 * (see `agent.hooksFolder`). Never silent: it prints the old and the new version, and refuses a version that is not an exact
 * release on npm or is newer than `packages/cli`. Nothing bumps it in CI: run it by hand after each release.
 *
 *   bun scripts/release/pin-guard.ts --version <version>
 */
import { join } from 'node:path';

const PACKAGE = '@venizia/vulcan';
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

export class ReleasePinGuard {
  /** The version `.agents/guard/package.json` pins, from its text, or `undefined` when it has none. */
  static pinOf(opts: { text: string }): string | undefined {
    const manifest: { devDependencies?: Record<string, string> } = JSON.parse(opts.text);
    const spec = manifest.devDependencies?.[PACKAGE];

    return spec !== undefined && EXACT.test(spec) ? spec : undefined;
  }

  /** Why the pin cannot move to `version`, or `undefined` when it can. */
  static problemOf(opts: {
    text: string;
    version: string;
    current: string;
    isPublished: boolean;
  }): string | undefined {
    if (ReleasePinGuard.pinOf({ text: opts.text }) === undefined) {
      return `.agents/guard/package.json has no exact devDependency "${PACKAGE}"`;
    }

    if (!EXACT.test(opts.version)) {
      return `${opts.version} is not an exact version such as 0.5.0 or 0.5.0-18`;
    }

    if (!opts.isPublished) {
      return `${PACKAGE}@${opts.version} is not on npm`;
    }

    return Bun.semver.order(opts.version, opts.current) > 0
      ? `${opts.version} is newer than packages/cli (${opts.current}): pin a release that exists in this repository`
      : undefined;
  }

  /** The `package.json` text with the dependency at `version`; the rest of the text is kept as it is. */
  static repin(opts: { text: string; version: string }): string {
    return opts.text.replace(
      `"${PACKAGE}": "${ReleasePinGuard.pinOf({ text: opts.text })}"`,
      () => `"${PACKAGE}": "${opts.version}"`,
    );
  }
}

const run = (opts: { cmd: string[] }): number =>
  Bun.spawnSync({ cmd: opts.cmd, stdout: 'inherit', stderr: 'inherit' }).exitCode ?? 1;

if (import.meta.main) {
  const flag = Bun.argv.indexOf('--version');
  const version = flag === -1 ? undefined : Bun.argv[flag + 1];

  if (version === undefined || version.startsWith('-')) {
    console.error('pin-guard: pass --version <version>, a release of @venizia/vulcan on npm');
    process.exit(2);
  }

  const root = join(import.meta.dir, '..', '..');
  const path = join(root, '.agents', 'guard', 'package.json');
  const text = await Bun.file(path).text();
  const cli: { version: string } = await Bun.file(
    join(root, 'packages', 'cli', 'package.json'),
  ).json();
  const published = Bun.spawnSync({
    cmd: [process.execPath, 'pm', 'view', `${PACKAGE}@${version}`, 'version'],
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const problem = ReleasePinGuard.problemOf({
    text,
    version,
    current: cli.version,
    isPublished: published.exitCode === 0 && published.stdout.toString().trim() === version,
  });

  if (problem !== undefined) {
    console.error(`pin-guard: ${problem}`);
    process.exit(1);
  }

  console.log(`pin-guard: ${ReleasePinGuard.pinOf({ text })} -> ${version}`);
  await Bun.write(path, ReleasePinGuard.repin({ text, version }));

  const code =
    run({ cmd: [process.execPath, 'install', '--cwd', '.agents/guard'] }) ||
    run({ cmd: [process.execPath, 'node_modules/.bin/vulcan', 'project', 'sync'] });

  process.exit(code);
}
