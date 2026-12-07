import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { Fallback } from '../common/fallback.ts';

/** A secret of the profile: an environment variable or a file, never the bytes themselves. */
export type TSecretRef = { env: string } | { file: string };

/** Reads the secrets a shipper sends. Only a shipper process loads this; a hook never reads a secret. */
export class TransportSecrets {
  /** The text of the secret with its line ends trimmed; `undefined` when it is missing, empty, or a file that is not a regular file. */
  static read(opts: { root: string; ref: TSecretRef }): string | undefined {
    const { ref } = opts;

    if ('env' in ref) {
      const value = process.env[ref.env]?.trim();

      return value === undefined || value === '' ? undefined : value;
    }

    const path = isAbsolute(ref.file) ? ref.file : resolve(opts.root, ref.file);

    return Fallback.of({
      read: () => {
        // A link is refused, as the doctor refuses it: it could point out of the project.
        if (!lstatSync(path).isFile()) {
          return undefined;
        }

        const text = readFileSync(path, 'utf8').trim();

        return text === '' ? undefined : text;
      },
      orElse: undefined,
    });
  }
}
