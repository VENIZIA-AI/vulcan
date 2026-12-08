import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { getError } from '@venizia/ignis-helpers/core';
import { IngestConstants } from './constants.ts';

/**
 * The PEM files a server reads. Each is opened once and judged by what was opened. A link is followed unless refused:
 * certificate tools keep their files behind one.
 */
export class IngestTlsFile {
  /** An empty or wrong file stops the start: `node:tls` takes an empty CA for none set, and trusts the system's. */
  static certificate(opts: { file: string }): string {
    return IngestTlsFile.read({
      ...opts,
      mark: '-----BEGIN CERTIFICATE-----',
      what: 'certificate',
    });
  }

  /** A private key, closed to the other users of the machine. */
  static key(opts: { file: string; isLinkRefused?: boolean }): string {
    return IngestTlsFile.read({ ...opts, mark: 'PRIVATE KEY-----', what: 'key', isSecret: true });
  }

  private static read(opts: {
    file: string;
    mark: string;
    what: string;
    isSecret?: boolean;
    isLinkRefused?: boolean;
  }): string {
    const { file } = opts;

    if (opts.isLinkRefused && lstatSync(file).isSymbolicLink()) {
      throw getError({ message: `${file} is a link, not a file` });
    }

    // Without blocking: opening a pipe for reading would wait for a writer.
    const descriptor = openSync(
      file,
      constants.O_RDONLY | constants.O_NONBLOCK | (opts.isLinkRefused ? constants.O_NOFOLLOW : 0),
    );

    try {
      const stat = fstatSync(descriptor);

      if (!stat.isFile()) {
        throw getError({ message: `${file} is not a file` });
      }

      if (opts.isSecret && process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
        throw getError({ message: `${file} is open to other users: chmod 600 ${file}` });
      }

      if (stat.size > IngestConstants.MAX_TLS_FILE_BYTES) {
        throw getError({
          message: `${file} is longer than ${IngestConstants.MAX_TLS_FILE_BYTES} bytes`,
        });
      }

      const text = readFileSync(descriptor, 'utf8');

      if (!text.includes(opts.mark)) {
        throw getError({ message: `${file} holds no ${opts.what} in PEM form` });
      }

      return text;
    } finally {
      closeSync(descriptor);
    }
  }
}
