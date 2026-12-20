import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProjectLayout, TextValue } from '../common/index.ts';
import { ConfigFormat } from '../config/format.ts';
import type { TConfigFormatResult } from '../config/format.ts';
import { DoctorChecks } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';

export class ConfigOrderCheck {
  /**
   * The keys of the config file that `vulcan config format` would move; nothing when it cannot order them. The text is judged, not
   * the loaded object: a spread or a repeated key shows in the object as something the file does not say. A note.
   */
  static async check(opts: ICheckContext): Promise<IViolation[]> {
    try {
      const result = await ConfigFormat.format({
        text: readFileSync(join(opts.root, opts.configFile), 'utf8'),
        root: opts.root,
      });

      return ConfigOrderCheck.violationsOf({ opts, result });
    } catch (error) {
      return [
        {
          check: DoctorChecks.CONFIG_ORDER,
          file: opts.configFile,
          message: `the order of the keys was not checked: ${TextValue.messageOf({ error })}`,
        },
      ];
    }
  }

  private static violationsOf(opts: {
    opts: ICheckContext;
    result: TConfigFormatResult;
  }): IViolation[] {
    const { result } = opts;

    return !result.ok || result.moved.length === 0
      ? []
      : [
          {
            check: DoctorChecks.CONFIG_ORDER,
            file: opts.opts.configFile,
            message: `${result.moved.length} key(s) out of the canonical order (${result.moved.join(', ')}): run \`${ProjectLayout.VULCAN_COMMAND} config format\``,
          },
        ];
  }
}
