/**
 * Moves the released VULCAN this repository runs its hooks from: the one exact version `.agents/guard/package.json` depends on
 * (see `agent.hooksFolder`). Never silent: it prints the old and the new version, and refuses a version that is not an exact
 * release on npm or is newer than `packages/cli`. The release workflow runs it on develop with `--lock-only`.
 *
 *   bun scripts/release/pin-guard.ts --version <version> [--repo <checkout>] [--lock-only]
 *
 * `--lock-only` writes `package.json` and `bun.lock` and no more: nothing is installed and no hook is synced.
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

    if (Bun.semver.order(opts.version, opts.current) > 0) {
      return `${opts.version} is newer than packages/cli (${opts.current}): pin a release that exists in this repository`;
    }

    const pin = ReleasePinGuard.pinOf({ text: opts.text }) ?? '';

    return Bun.semver.order(opts.version, pin) < 0
      ? `${opts.version} is older than the current pin ${pin}: the pin only moves forward`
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

const run = (opts: { cmd: string[]; cwd: string }): number =>
  Bun.spawnSync({ cmd: opts.cmd, cwd: opts.cwd, stdout: 'inherit', stderr: 'inherit' }).exitCode ??
  1;

if (import.meta.main) {
  const flag = Bun.argv.indexOf('--version');
  const version = flag === -1 ? undefined : Bun.argv[flag + 1];

  if (version === undefined || version.startsWith('-')) {
    console.error('pin-guard: pass --version <version>, a release of @venizia/vulcan on npm');
    process.exit(2);
  }

  const repo = Bun.argv.indexOf('--repo');
  const root = repo === -1 ? join(import.meta.dir, '..', '..') : Bun.argv[repo + 1];
  const isLockOnly = Bun.argv.includes('--lock-only');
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

  const repinned = ReleasePinGuard.repin({ text, version });

  if (ReleasePinGuard.pinOf({ text: repinned }) !== version) {
    console.error('pin-guard: .agents/guard/package.json is not in the form this script rewrites');
    process.exit(1);
  }

  console.log(`pin-guard: ${ReleasePinGuard.pinOf({ text })} -> ${version}`);
  await Bun.write(path, repinned);

  const install = run({
    cmd: [
      process.execPath,
      'install',
      '--cwd',
      '.agents/guard',
      // --no-cache: a version published a minute ago is not in a manifest cached before it.
      ...(isLockOnly ? ['--lockfile-only', '--no-cache'] : []),
    ],
    cwd: root,
  });

  if (install !== 0) {
    await Bun.write(path, text);
    console.error(
      'pin-guard: the install failed, the old pin is back in .agents/guard/package.json',
    );
    process.exit(install);
  }

  process.exit(
    isLockOnly
      ? 0
      : run({ cmd: [process.execPath, 'node_modules/.bin/vulcan', 'project', 'sync'], cwd: root }),
  );
}
