import { CodemodOutputBuilder } from './codemod-output.ts';
import { CodemodConstants } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigTypeRewriter } from './config-types-rewrite.ts';
import { ConfigFormat } from './format.ts';

/**
 * The codemod `config-types`: the type names a config imports from `@venizia/vulcan`. The whole-file type `VulcanConfig` is
 * `VulcanConfigType`, the group types are `VulcanConfig.ProjectType` and so on, `TFlatConfig` is `TVulcanConfigInput` and
 * `TResolvedConfig` is `TVulcanConfigOutput`; `isReverse` puts the earlier names back. It reads the config and the modules of
 * `.configs/vulcan/`: the standard ones and every one those files import.
 */
export class ConfigTypesCodemod {
  static readonly NAME = 'config-types';

  static async run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    isReverse?: boolean;
  }): Promise<TCodemodResult> {
    const standard = [CodemodConstants.CONFIG_PATH, ...CodemodConstants.STANDARD_MODULE_PATHS];
    const files = await Promise.all(
      standard.map((path) => {
        return ConfigFormat.parse({
          path,
          text: opts.read(path) ?? '',
          use: (source) => {
            return CodemodOutputBuilder.moduleFiles({ source, read: opts.read });
          },
        });
      }),
    );
    const reached = files.flat();
    const changes: IFileChange[] = [];
    const notes: string[] = [];

    for (const path of new Set([...standard, ...reached])) {
      const text = opts.read(path);

      if (text === undefined) {
        continue;
      }

      const result = await ConfigTypeRewriter.rewrite({
        path,
        text,
        isReverse: opts.isReverse,
      });

      const suffix = result.text === text ? '' : CodemodConstants.LINE_BEFORE_RUN;

      notes.push(
        ...result.notes.map((note) => {
          return `${note}${suffix}`;
        }),
      );

      if (result.text !== text) {
        changes.push({ path, text: result.text });
        notes.push(`${path}: ${result.count} edit(s) to the config type names`);
      }
    }

    return {
      ok: true,
      changes,
      notes:
        changes.length === 0 && notes.length === 0
          ? ['no config type name to rename: nothing to do']
          : notes,
    };
  }
}
