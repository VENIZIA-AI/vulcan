import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { TransportLimits } from './constants.ts';

/** A secret of the profile: an environment variable or a file, never the bytes themselves. */
export type TSecretRef = { env: string } | { file: string };

/** The text of a secret or a certificate, or why it may not be used. The reason names no path: it can end in an event line. */
export type TSecretText = { text: string } | { problem: string };

interface ISecretFile {
  root: string;
  file: string;
  /** A secret lives in the secrets folder and only its owner reads it; a certificate may be anywhere and is public. */
  isSecret: boolean;
}

/**
 * The files a transport reads, with one set of rules for the doctor and the shipper: a regular file, reached through no link,
 * and for a secret inside `.agents/local/secrets/` and closed to other users. Only those two load this; a hook never does.
 */
export class TransportSecrets {
  /** Everything wrong with the file, each said as what follows its name. */
  static problems(opts: ISecretFile): string[] {
    const { root, isSecret } = opts;
    const base = resolve(root);
    const path = isAbsolute(opts.file) ? resolve(opts.file) : resolve(base, opts.file);

    const real = (target: string): string | undefined => {
      return Fallback.of({
        read: () => {
          return realpathSync(target);
        },
        orElse: undefined,
      });
    };

    const home = real(base) ?? base;
    const found: string[] = [];

    // Judged by real paths: a folder that is a link, or a `.agents/local` that is one, must not let a file escape.
    const folder = real(resolve(base, TransportLimits.SECRETS_FOLDER));
    const directory = real(dirname(path));
    const isInside =
      folder !== undefined &&
      folder === join(home, TransportLimits.SECRETS_FOLDER) &&
      directory !== undefined &&
      (directory === folder || directory.startsWith(`${folder}${sep}`));

    if (isSecret && !isInside) {
      found.push(
        `is not inside ${TransportLimits.SECRETS_FOLDER}/ of this project (a link out of it counts as outside)`,
      );
    }

    const stat = Fallback.of({
      read: () => {
        return lstatSync(path);
      },
      orElse: undefined,
    });
    // The project itself may be reached through a link; below it, none is followed.
    const unlinked = path.startsWith(`${base}${sep}`) ? `${home}${path.slice(base.length)}` : path;

    if (stat === undefined) {
      found.push('does not exist');
    } else if (!stat.isFile()) {
      found.push('is not a regular file (a link is refused)');
    } else if (found.length === 0 && real(path) !== unlinked) {
      found.push('is reached through a link, which is refused');
    } else if (isSecret && TransportSecrets.isOpen({ mode: stat.mode })) {
      found.push('is readable by other users: chmod 600 it');
    }

    return found;
  }

  static file(opts: ISecretFile): TSecretText {
    const [problem] = TransportSecrets.problems(opts);

    if (problem !== undefined) {
      return { problem };
    }

    const path = isAbsolute(opts.file) ? opts.file : resolve(opts.root, opts.file);

    return Fallback.of({
      read: (): TSecretText => {
        // No link is followed and the open file is checked again: what was judged above may have been replaced.
        const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));

        try {
          const stat = fstatSync(descriptor);

          return stat.isFile() && !(opts.isSecret && TransportSecrets.isOpen({ mode: stat.mode }))
            ? { text: readFileSync(descriptor, 'utf8') }
            : { problem: 'changed while it was read' };
        } finally {
          closeSync(descriptor);
        }
      },
      orElse: { problem: 'cannot be read' } satisfies TSecretText,
    });
  }

  /** The text of the secret with the line ends around it trimmed; an empty one is a problem. */
  static read(opts: { root: string; ref: TSecretRef }): TSecretText {
    const { ref } = opts;

    if ('env' in ref) {
      const value = process.env[ref.env]?.trim();

      return value === undefined || value === ''
        ? { problem: `the variable ${ref.env} is not set or empty` }
        : { text: value };
    }

    const found = TransportSecrets.file({ root: opts.root, file: ref.file, isSecret: true });

    if ('problem' in found) {
      return { problem: `the secret file ${found.problem}` };
    }

    const text = found.text.trim();

    return text === '' ? { problem: 'the secret file is empty' } : { text };
  }

  private static isOpen(opts: { mode: number }): boolean {
    return process.platform !== 'win32' && (opts.mode & 0o077) !== 0;
  }
}
