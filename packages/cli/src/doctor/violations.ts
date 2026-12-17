import { existsSync, readdirSync } from 'node:fs';
import type { IViolation, TDoctorCheck } from './common/index.ts';

/** What the doctor checks share: building a violation and listing the folders of a project. */
export class Violations {
  static createViolation(opts: { check: TDoctorCheck; file: string; message: string }): IViolation {
    return {
      check: opts.check,
      file: opts.file,
      message: opts.message,
    };
  }

  /** The folder names inside `directory`; none when it is missing, a file or not readable - the check that owns that folder reports it. */
  static listDirectories(opts: { directory: string }): string[] {
    if (!existsSync(opts.directory)) {
      return [];
    }

    try {
      return readdirSync(opts.directory, { withFileTypes: true })
        .filter((entry) => {
          return entry.isDirectory();
        })
        .map((entry) => {
          return entry.name;
        });
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';

      if (code === 'ENOTDIR' || code === 'EACCES' || code === 'EPERM') {
        return [];
      }

      throw error;
    }
  }
}
