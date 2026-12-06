import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** The one folder a project may run its hooks from: a mini project of its own that installs a released VULCAN (see `HooksFolder.rewrite`). */
export const HOOKS_FOLDER = '.agents/guard';

/** `node_modules/@venizia/vulcan` as a whole path segment: `@venizia/vulcan-atlas` and a longer name are other packages. */
const INSTALLED = /node_modules\/@venizia\/vulcan(?![\w@-])/g;

/** Whether the installed package has the one guard process: `YES`, `NO` (an older release without `base/hooks/guard.ts`) or `ABSENT` (no package at all). */
export class HooksGuardStates {
  static readonly YES = 'yes';
  static readonly NO = 'no';
  static readonly ABSENT = 'absent';
}

export class HooksFolder {
  /** The state of the package the guards run from: the hooks folder's when `hooksFolder` is set, else the project's own `node_modules`. */
  static hasGuard(opts: { root: string; hooksFolder: string | undefined }): string {
    const installed = join(opts.root, opts.hooksFolder ?? '', 'node_modules', '@venizia', 'vulcan');

    if (!existsSync(join(installed, 'package.json'))) {
      return HooksGuardStates.ABSENT;
    }

    return existsSync(join(installed, 'base', 'hooks', 'guard.ts'))
      ? HooksGuardStates.YES
      : HooksGuardStates.NO;
  }

  /**
   * The hook commands and their messages, with the folder the hooks run from switched to `<hooksFolder>/node_modules/@venizia/vulcan`: a
   * project that installs a released VULCAN in a folder of its own (`.agents/guard`, with its own `package.json` and lock) runs its hooks
   * from that copy and not from the workspace source, and the copy adds no bin to the project's own `node_modules/.bin`. Without
   * `hooksFolder` the text is returned as it is. One place for every agent, so the wirings cannot differ.
   */
  static rewrite(opts: { text: string; hooksFolder: string | undefined }): string {
    return opts.hooksFolder === undefined
      ? opts.text
      : opts.text.replace(INSTALLED, `${opts.hooksFolder}/node_modules/@venizia/vulcan`);
  }
}
