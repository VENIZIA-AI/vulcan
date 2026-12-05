/** The package an alias installs a released VULCAN under: the one name a project may run its hooks from (see `HooksPackage.rewrite`). */
export const HOOKS_PACKAGE_NAME = '@venizia/vulcan-guard';

/** `node_modules/@venizia/vulcan` as a whole path segment: `@venizia/vulcan-atlas` and a longer name are other packages. */
const INSTALLED = /node_modules\/@venizia\/vulcan(?![\w@-])/g;

export class HooksPackage {
  /**
   * The hook commands and their messages, with the folder the hooks run from switched to `node_modules/<hooksPackage>`: a
   * project that pins a released VULCAN under an alias (`"@venizia/vulcan-guard": "npm:@venizia/vulcan@<version>"`) runs its hooks
   * from that copy and not from the workspace source. Without `hooksPackage` the text is returned as it is. One place for every
   * agent, so the three wirings cannot differ.
   */
  static rewrite(opts: { text: string; hooksPackage: string | undefined }): string {
    return opts.hooksPackage === undefined
      ? opts.text
      : opts.text.replace(INSTALLED, `node_modules/${opts.hooksPackage}`);
  }
}
