import { spawnSync } from 'node:child_process';
import { AtlasGit } from '#src/common/constants';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ModeArguments, ModeUsageError } from '#src/cli/modes';
import { VulcanError } from '@venizia/vulcan-okf';
import { IndexPair } from './build.ts';
import { IndexPublish } from './publish.ts';
import { PrebuiltConstants } from './constants.ts';
import { PrebuiltKeys } from './keys.ts';

export class IndexKeygen {
  /**
   * A key pair for a repository's index: the private key into `.agents/local/` (mode 0600, only while
   * that folder is gitignored, never over an existing key) and the public key printed.
   */
  static run(opts: { root: string; print: (line: string) => void }): {
    file: string;
    publicKey: string;
  } {
    const file = join(opts.root, PrebuiltConstants.KEY_FILE);
    const ignored =
      spawnSync('git', ['check-ignore', '-q', PrebuiltConstants.KEY_FILE], {
        cwd: opts.root,
        env: AtlasGit.buildEnvironment(),
      }).status === 0;

    if (!ignored) {
      throw VulcanError.of({
        message: `atlas index keygen: ${PrebuiltConstants.KEY_FILE} is not covered by .gitignore here (or ${opts.root} is not a git repository): a private key must never be committable`,
      });
    }

    if (existsSync(file)) {
      throw VulcanError.of({
        message: `atlas index keygen: ${file} already exists - it is never overwritten`,
      });
    }

    const pair = PrebuiltKeys.generatePair();

    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${pair.privateKey}\n`, { mode: 0o600, flag: 'wx' });

    const shown = relative(opts.root, file);

    opts.print(`private key: ${shown} (mode 0600, stays on this machine)`);
    opts.print(
      `store it as the Actions secret: gh secret set ${PrebuiltConstants.KEY_ENV} < ${shown}`,
    );
    opts.print(`then remove the file: rm ${shown}`);
    opts.print(
      `public key, for knowledge.atlas.index.keys in the vulcan config: ${pair.publicKey}`,
    );

    return { file, publicKey: pair.publicKey };
  }
}

/**
 * `index --out <dir> [--key-env <name>] [--repo <owner/name>] [--root <dir>]`, `index keygen`, or
 * `index publish [--key-env <name>] [--ref <tag-or-branch>] [--root <dir>]` (what the CI action runs;
 * `--ref` is for a manual run: it publishes the pair of that commit).
 */
export const runIndexCommand = async (opts: {
  argv: string[];
  version: string;
}): Promise<number> => {
  const root = ModeArguments.readRoot({ argv: opts.argv }).value;

  if (opts.argv[1] === 'keygen') {
    IndexKeygen.run({
      root,
      print: (line) => {
        return console.log(line);
      },
    });

    return 0;
  }

  if (opts.argv[1] === 'publish') {
    const result = await IndexPublish.publish({
      root,
      env: process.env,
      keyEnv:
        ModeArguments.readFlag({ argv: opts.argv, name: '--key-env', allowEmpty: true }) ??
        PrebuiltConstants.KEY_ENV,
      atlasVersion: opts.version,
      ref: ModeArguments.readFlag({ argv: opts.argv, name: '--ref', allowEmpty: true }),
    });

    console.log(
      result.published
        ? `publish: ${result.sha.slice(0, 8)} uploaded ${result.uploaded.length} files, removed ${result.deleted.length}, kept ${result.kept} pairs`
        : `publish: nothing uploaded - ${result.reason}`,
    );

    return 0;
  }

  const out = ModeArguments.readFlag({ argv: opts.argv, name: '--out', allowEmpty: true });

  if (out === undefined) {
    throw new ModeUsageError('index requires --out <dir>');
  }

  const keyEnv =
    ModeArguments.readFlag({ argv: opts.argv, name: '--key-env', allowEmpty: true }) ??
    PrebuiltConstants.KEY_ENV;
  const built = IndexPair.build({
    root,
    out,
    repo: ModeArguments.readFlag({ argv: opts.argv, name: '--repo', allowEmpty: true }),
    privateKey: process.env[keyEnv],
    atlasVersion: opts.version,
  });

  console.log(
    `index: ${built.sha.slice(0, 8)} -> ${relative(root, built.gz)}, ${relative(root, built.envelope)}`,
  );

  return 0;
};
