import { DurationMultipliers, SizeMultipliers } from '@venizia/vulcan-okf';
import type { IDuration, ISize } from '@venizia/vulcan-okf';
import { EventConstants } from '../../../events/common/constants.ts';

/** The limits of `board.events` as the numbers the hooks and the retention read: bytes and days. */
export class EventLimitsConfig {
  static settingsOf(opts: {
    events: { maxSize?: ISize | undefined; maxAge?: IDuration | undefined };
  }): {
    maxBytes?: number;
    maxAgeDays?: number;
  } {
    const { maxSize, maxAge } = opts.events;

    return {
      ...(maxSize === undefined ? {} : { maxBytes: SizeMultipliers.toBytes(maxSize) }),
      ...(maxAge === undefined
        ? {}
        : { maxAgeDays: DurationMultipliers.toMilliseconds(maxAge) / EventConstants.DAY_MS }),
    };
  }
}
