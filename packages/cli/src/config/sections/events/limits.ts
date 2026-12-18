import { DurationMultipliers, SizeMultipliers } from '@venizia/vulcan-okf';
import type { IDuration, ISize } from '@venizia/vulcan-okf';
import { EventConstants } from '../../../events/common/constants.ts';
import type { IEventSettings } from '../../../events/common/types.ts';

/** The `board.events` limits as the numbers the hooks and the retention read: bytes and days. */
export class EventLimitsConfig {
  /** The settings of the manifest from `board.events`: the hooks switch is `log`, a limit is set only when the config sets it. */
  static settingsOf(opts: {
    events: {
      hooks: { use: boolean };
      maxSize?: ISize | undefined;
      maxAge?: IDuration | undefined;
    };
  }): IEventSettings {
    const { hooks, maxSize, maxAge } = opts.events;

    return {
      log: hooks.use,
      ...(maxSize === undefined ? {} : { maxBytes: SizeMultipliers.toBytes(maxSize) }),
      ...(maxAge === undefined
        ? {}
        : { maxAgeDays: DurationMultipliers.toMilliseconds(maxAge) / EventConstants.DAY_MS }),
    };
  }
}
