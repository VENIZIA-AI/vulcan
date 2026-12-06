import { isSettingsObject } from './settings.ts';
import type { TSettings } from './common/index.ts';

/**
 * The three Claude Code guard entries the one guard process replaced (`guard-writes`, `guard-git`, `guard-outside`). They are recognised only so a sync takes them back,
 * or carries them forward while the pinned package has no `guard.ts`. Both go at 0.6.0: a test fails when the package reaches that version while this file exists.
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
    return preToolUseOf(opts).filter((entry) =>
      hooksOf({ entry }).some((hook) => isLegacyHook({ hook })),
    );
  }

  /** `settings` with the old guard hooks taken out; an entry left with no hook goes, a hook of the user in the same entry stays. */
  static strip(opts: { settings: TSettings }): TSettings {
    const entries = preToolUseOf(opts);
    const hooks = { value: opts.settings.hooks };

    if (
      !isSettingsObject(hooks) ||
      !entries.some(
        (entry) =>
          LegacyGuards.entriesOf({ settings: { hooks: { PreToolUse: [entry] } } }).length > 0,
      )
    ) {
      return opts.settings;
    }

    const kept = entries.flatMap((entry) => {
      const item = { value: entry };
      const remaining = hooksOf({ entry }).filter((hook) => !isLegacyHook({ hook }));

      if (!isSettingsObject(item) || remaining.length === hooksOf({ entry }).length) {
        return [entry];
      }

      return remaining.length === 0 ? [] : [{ ...item.value, hooks: remaining }];
    });

    return { ...opts.settings, hooks: { ...hooks.value, PreToolUse: kept } };
  }

  /** `overlay` with its one guard entry (the one that runs `guard.ts`) replaced by `entries`: the old ones, kept while the pinned package has no `guard.ts`. */
  static carry(opts: { overlay: TSettings; entries: unknown[] }): TSettings {
    const hooks = { value: opts.overlay.hooks };

    if (!isSettingsObject(hooks) || opts.entries.length === 0) {
      return opts.overlay;
    }

    const kept = preToolUseOf({ settings: opts.overlay }).filter(
      (entry) => !hooksOf({ entry }).some((hook) => isGuardHook({ hook })),
    );

    return { ...opts.overlay, hooks: { ...hooks.value, PreToolUse: [...kept, ...opts.entries] } };
  }
}
