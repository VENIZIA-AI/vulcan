import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HooksFolder } from '../agents/index.ts';
import { BASE_DIRECTORY } from '../common/index.ts';
import { isSettingsObject } from './settings.ts';
import type { TSettings } from './common/index.ts';

/**
 * The three Claude Code guard entries the one guard process replaced (`guard-writes`, `guard-git`, `guard-outside`), as release 0.5.0-18 wrote them (`base/claude/legacy-guards.json`). `sync` writes them
 * while the pin (`agent.hooksFolder`) has no `guard.ts`, so a failed or missing install of the pin gives the guards that worked, not a lock-out, and takes them back once the pin has it.
 * They are deleted in the round after the pin moves past this release; a test fails when the package reaches 0.6.0 while this file exists.
 */
const LEGACY = /base\/hooks\/guard-(writes|git|outside)\.ts/;

const preToolUseOf = (opts: { settings: TSettings }): unknown[] => {
  const hooks = { value: opts.settings.hooks };

  if (!isSettingsObject(hooks)) {
    return [];
  }

  const entries = hooks.value.PreToolUse;

  return Array.isArray(entries) ? entries : [];
};

const isLegacyHook = (opts: { hook: unknown }): boolean => {
  const hook = { value: opts.hook };

  return (
    isSettingsObject(hook) &&
    typeof hook.value.command === 'string' &&
    LEGACY.test(hook.value.command)
  );
};

const isGuardHook = (opts: { hook: unknown }): boolean => {
  const hook = { value: opts.hook };

  return (
    isSettingsObject(hook) &&
    typeof hook.value.command === 'string' &&
    /base\/hooks\/guard\.ts/.test(hook.value.command)
  );
};

const hooksOf = (opts: { entry: unknown }): unknown[] => {
  const entry = { value: opts.entry };

  return isSettingsObject(entry) && Array.isArray(entry.value.hooks) ? entry.value.hooks : [];
};

export class LegacyGuards {
  /** The PreToolUse entries of `settings` that run one of the three old guard scripts, as they are written. */
  static entriesOf(opts: { settings: TSettings }): unknown[] {
    return preToolUseOf(opts).filter((entry) => {
      return hooksOf({ entry }).some((hook) => {
        return isLegacyHook({ hook });
      });
    });
  }

  /** `settings` with the old guard hooks taken out; an entry left with no hook goes, a hook of the user in the same entry stays. */
  static strip(opts: { settings: TSettings }): TSettings {
    const entries = preToolUseOf(opts);
    const hooks = { value: opts.settings.hooks };

    if (!isSettingsObject(hooks) || LegacyGuards.entriesOf(opts).length === 0) {
      return opts.settings;
    }

    const kept = entries.flatMap((entry) => {
      const item = { value: entry };
      const remaining = hooksOf({ entry }).filter((hook) => {
        return !isLegacyHook({ hook });
      });

      if (!isSettingsObject(item) || remaining.length === hooksOf({ entry }).length) {
        return [entry];
      }

      return remaining.length === 0 ? [] : [{ ...item.value, hooks: remaining }];
    });

    return { ...opts.settings, hooks: { ...hooks.value, PreToolUse: kept } };
  }

  /** `overlay` without its one guard entry (the one that runs `guard.ts`). */
  static withoutGuard(opts: { overlay: TSettings }): TSettings {
    const hooks = { value: opts.overlay.hooks };

    if (!isSettingsObject(hooks)) {
      return opts.overlay;
    }

    const kept = preToolUseOf({ settings: opts.overlay }).filter((entry) => {
      return !hooksOf({ entry }).some((hook) => {
        return isGuardHook({ hook });
      });
    });

    return { ...opts.overlay, hooks: { ...hooks.value, PreToolUse: kept } };
  }

  /** Whether the PreToolUse entries of `settings` hold the entry that runs `guard.ts`. */
  static hasGuardEntry(opts: { settings: TSettings }): boolean {
    return preToolUseOf(opts).some((entry) => {
      return hooksOf({ entry }).some((hook) => {
        return isGuardHook({ hook });
      });
    });
  }

  /** The three old entries as `overlay` settings, with the folder the hooks run from switched to `hooksFolder`. */
  static wiring(opts: { hooksFolder: string | undefined }): TSettings {
    const text = readFileSync(join(BASE_DIRECTORY, 'claude', 'legacy-guards.json'), 'utf8');

    return {
      hooks: {
        PreToolUse: JSON.parse(HooksFolder.rewrite({ text, hooksFolder: opts.hooksFolder })),
      },
    };
  }
}
