import { RulesLookups } from './common/index.ts';
import type { TRulesLookup } from './common/index.ts';

const GET = /(?:^|[\s;&|(/])vulcan\s+rules\s+get\b/;
const SEARCH_GET = /(?:^|[\s;&|(/])vulcan\s+rules\s+search\b[^;&|]*\s--get\b/;

/** Whether a shell command reads the rules, told from the command line alone: it is read to classify and never logged. */
export class RulesLookupCommand {
  /** `get` for `vulcan rules get`, `search-get` for `vulcan rules search ... --get`, else `undefined`. */
  static describe(opts: { command: string }): TRulesLookup | undefined {
    if (GET.test(opts.command)) {
      return RulesLookups.GET;
    }

    return SEARCH_GET.test(opts.command) ? RulesLookups.SEARCH_GET : undefined;
  }
}
