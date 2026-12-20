import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ExitCodes } from '../common/index.ts';
import type { ICommandContext } from '../common/index.ts';
import { SrcImportsCodemod } from '../config/src-imports.ts';
import { isAllowed } from './config.command.ts';

const WRITE_FLAG = '--write';

const LIST_FLAG = '--list';

/**
 * `vulcan package codemod src-imports [<dir>] [--write]`: the codemods over the source of one app or package, not the config.
 * It lists what it would write, and writes only with `--write`.
 */
export const runCodemodCommand = async (opts: ICommandContext): Promise<number> => {
  const flags = opts.args.filter((arg) => {
    return arg.startsWith('--');
  });
  const words = opts.args.filter((arg) => {
    return !arg.startsWith('--');
  });

  if (flags.includes(LIST_FLAG)) {
    process.stdout.write(`${SrcImportsCodemod.NAME}\n`);

    return ExitCodes.OK;
  }

  const [name, directory = '.'] = words;

  if (name !== SrcImportsCodemod.NAME) {
    process.stderr.write(
      `vulcan package codemod: unknown codemod '${name ?? ''}': the one there is is ${SrcImportsCodemod.NAME}\n`,
    );

    return ExitCodes.USAGE;
  }

  const root = resolve(opts.cwd, directory);

  if (!existsSync(root)) {
    process.stderr.write(`vulcan package codemod: ${root} is not a folder\n`);

    return ExitCodes.USAGE;
  }

  const result = SrcImportsCodemod.run({
    read: (path) => {
      return isAllowed({ root, path, allowed: SrcImportsCodemod.ACCESS.read }) &&
        existsSync(join(root, path))
        ? readFileSync(join(root, path), 'utf8')
        : undefined;
    },
    list: () => {
      return SrcImportsCodemod.filesOf({ root });
    },
  });

  if (!result.ok) {
    process.stderr.write(`vulcan package codemod: nothing was written: ${result.reason}\n`);

    return ExitCodes.USAGE;
  }

  const isWriting = flags.includes(WRITE_FLAG);

  for (const note of result.notes) {
    process.stdout.write(`${note}\n`);
  }

  for (const change of result.changes) {
    process.stdout.write(`${isWriting ? 'write' : 'would write'}  ${change.path}\n`);

    if (isWriting && change.text !== undefined) {
      mkdirSync(dirname(join(root, change.path)), { recursive: true });
      writeFileSync(join(root, change.path), change.text);
    }
  }

  return ExitCodes.OK;
};
