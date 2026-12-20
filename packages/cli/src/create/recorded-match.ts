import { CreateFlags } from './common/index.ts';
import type { IRecordedPreset } from './common/index.ts';

export class RecordedMatch {
  /** The one spec that matched, or a refusal that says how many did and what the config records. */
  static only(opts: {
    matching: Map<string, string>;
    recorded: IRecordedPreset[];
    none: string;
    many: string;
  }): { ok: true; spec: string } | { ok: false; error: string } {
    const { matching } = opts;
    const [only] = [...matching.values()];

    if (matching.size === 1 && only !== undefined) {
      return { ok: true, spec: only };
    }

    const known =
      opts.recorded.length === 0
        ? 'the config records no preset'
        : `recorded: ${opts.recorded
            .map((preset) => {
              return preset.spec;
            })
            .join(', ')}`;

    return {
      ok: false,
      error: `${matching.size === 0 ? opts.none : opts.many} (${known}) - say which with ${CreateFlags.PRESET} <name|file:path>`,
    };
  }
}
