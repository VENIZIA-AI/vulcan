import { existsSync, readdirSync } from 'node:fs';
import type { IViolation, TDoctorCheck } from '../common/types.ts';

/** What the doctor checks share: building a violation and listing the folders of a project. */
export class DoctorCheckUtility {
  static createViolation(opts: { check: TDoctorCheck; file: string; message: string }): IViolation {
    return {
      check: opts.check,
      file: opts.file,
      message: opts.message,
    };
  }

  static listDirectories(opts: { directory: string }): string[] {
    return existsSync(opts.directory)
      ? readdirSync(opts.directory, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
      : [];
  }
}
