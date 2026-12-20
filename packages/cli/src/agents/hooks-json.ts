import { RecordValue } from '../common/record.ts';
import { TextValue } from '../common/text.ts';
import { AntigravityTools } from '../hooks/guard-tools.ts';
import { LoaderEnvironment } from '../hooks/loader-environment.ts';
import { RemoveOutcomes } from './common/index.ts';
import { GuardWrapper } from './guard-wrapper.ts';
import { HooksFolder } from './hooks-folder.ts';

/** The key of VULCAN's entry in Antigravity's hooks file: the file maps a hook name to its events. */
export const GUARD_HOOK_NAME = 'vulcan-guards';

/** The key of the entry that logs events and adds the board line (only with `events.hooks.use`): another key, so the guard entry is untouched by it. */
export const EVENTS_HOOK_NAME = 'vulcan-events';

/** Both keys VULCAN writes: a hooks file is checked, and cleaned, for each. */
const OWN_KEYS: readonly string[] = [GUARD_HOOK_NAME, EVENTS_HOOK_NAME];

/** Seconds agy waits for an events hook; it kills the hook after that and goes on. */
const EVENT_TIMEOUT = 5;

/**
 * Every Antigravity tool reaches the guards: a tool they have not seen asks (`AntigravityTools`), so a renamed or new tool is never silently open.
 */
const GUARD_MATCHER = '.*';

/**
 * The events whose hooks Antigravity reads as a flat list of command hooks, not as matcher groups: a group there makes agy
 * ignore the whole hooks file without a word (seen on agy 1.5.25: "SessionStart[0]: command hook must specify 'command'"; the others of the list are
 * flat by agy's own hooks documentation, in its binary, and were not probed).
 */
const FLAT_EVENTS: ReadonlySet<string> = new Set([
  'SessionStart',
  'Stop',
  'PreInvocation',
  'PostInvocation',
]);

/** The events agy's own hooks documentation gives as matcher groups (`{ matcher, hooks: [...] }`). */
const GROUPED_EVENTS: ReadonlySet<string> = new Set(['PreToolUse', 'PostToolUse']);

const ASK_ON_CRASH = JSON.stringify({
  decision: 'ask',
  reason:
    'The VULCAN guard crashed, so this call was not checked. Confirm only if the owner asked for exactly this; VULCAN_GUARDS=off switches the guards off for a session.',
});

/** The answer of a crashed adapter where every ask is a deny: `VULCAN_GUARD_ASKS=deny`, `guard.asks: 'deny'` or a manifest that cannot be read. */
const DENY_ON_CRASH = JSON.stringify({
  decision: 'deny',
  reason:
    'The VULCAN guard crashed, so this call was not checked, and every call that would need a human to confirm it is denied here (VULCAN_GUARD_ASKS=deny, guard.asks: deny, or a manifest that cannot be read). Nothing was run: hand this to the owner.',
});

/**
 * Succeeds when the environment or the manifest (the hooks file's folder is `.agents`) holds every ask: `VULCAN_GUARD_ASKS=deny`,
 * `guard.asks: 'deny'`, a manifest that exists and does not parse as an object, or no manifest in a project that has a config.
 */
const IS_HELD = [
  'm="$PWD/local/vulcan.manifest.json";',
  '[ "$VULCAN_GUARD_ASKS" = deny ]',
  `|| { [ -f "$m" ] && ! M="$m" bun --no-env-file --config=/dev/null -e 'const v = JSON.parse(require("node:fs").readFileSync(process.env.M, "utf8")); if (typeof v !== "object" || v === null || Array.isArray(v)) process.exit(1)' >/dev/null 2>&1; }`,
  '|| { [ ! -f "$m" ] && ls "$PWD"/../.configs/vulcan.config.* >/dev/null 2>&1; }',
  `|| grep -Eq '"asks" *: *"deny"' "$m" 2>/dev/null;`,
].join(' ');

const unavailableOf = (opts: { hooksFolder: string | undefined }): string => {
  return JSON.stringify({
    decision: 'deny',
    reason: GuardWrapper.unavailableText({
      entry: `the ${GUARD_HOOK_NAME} entry`,
      hooksFolder: opts.hooksFolder,
    }),
  });
};

/**
 * The hook command. Antigravity runs it from the folder of the hooks file (`.agents`), so the install is
 * `../node_modules`. A missing package or bun denies every call but a repair line (the shell tool running `bun install` or
 * `vulcan project sync`), so a project without the guards is never an open one; a script that started and crashed asks, or denies
 * where every ask is held.
 */
const guardCommand = (opts: { hooksFolder: string | undefined }): string => {
  return [
    LoaderEnvironment.shellUnset(),
    'in=$(cat);',
    `ok() { ${GuardWrapper.repairTest({ toolKey: 'name', tool: 'run_command', field: 'CommandLine', hooksFolder: opts.hooksFolder })}; };`,
    'f="$PWD/../node_modules/@venizia/vulcan/base/hooks/antigravity-guards.ts";',
    'if [ -f "$f" ] && command -v bun >/dev/null 2>&1; then',
    'out=$(printf \'%s\' "$in" | bun --no-env-file --config=/dev/null "$f"); s=$?;',
    `if [ "$s" -eq 0 ]; then printf '%s' "$out"; exit 0; fi;`,
    `${IS_HELD} if [ $? -eq 0 ]; then printf '%s\\n' '${DENY_ON_CRASH}'; else printf '%s\\n' '${ASK_ON_CRASH}'; fi; exit 0; fi;`,
    `if ok; then printf '%s\\n' '{"decision":"allow"}'; else printf '%s\\n' '${unavailableOf({ hooksFolder: opts.hooksFolder })}'; fi`,
  ].join(' ');
};

/** What the entry holds: one PreToolUse hook on the tools the guards cover. */
const guardEntry = (opts: { hooksFolder: string | undefined }): Record<string, unknown> => {
  return {
    PreToolUse: [
      {
        matcher: GUARD_MATCHER,
        hooks: [
          {
            type: 'command',
            command: HooksFolder.rewrite({
              text: guardCommand(opts),
              hooksFolder: opts.hooksFolder,
            }),
            timeout: 60,
          },
        ],
      },
    ],
  };
};

/** An events hook command: the script of the installed package with `antigravity` as its agent; a missing package or bun runs nothing and passes. */
const eventCommand = (opts: { script: string; hooksFolder: string | undefined }): string => {
  return HooksFolder.rewrite({
    text: [
      LoaderEnvironment.shellUnset(),
      `f="$PWD/../node_modules/@venizia/vulcan/base/hooks/${opts.script}";`,
      'if [ -f "$f" ] && command -v bun >/dev/null 2>&1; then bun --no-env-file --config=/dev/null "$f" antigravity; fi; exit 0',
    ].join(' '),
    hooksFolder: opts.hooksFolder,
  });
};

/**
 * What the events entry holds: `SessionStart` (a flat list of command hooks, as agy reads it) logs the start and adds the board line, and `PostToolUse`
 * (a matcher group) logs a message, a child agent and the shell and file tools. `UserPromptSubmit` and the subagent events never fired in the
 * probe runs, and `Stop` fires but not on every run, so none is wired and nothing depends on one. A live agy 1.5.25 run (2026-12-07) loaded this entry beside the guard entry and showed the model the board line.
 */
const eventsEntry = (opts: { hooksFolder: string | undefined }): Record<string, unknown> => {
  const hook = (script: string): Record<string, unknown> => {
    return {
      type: 'command',
      command: eventCommand({ script, hooksFolder: opts.hooksFolder }),
      timeout: EVENT_TIMEOUT,
    };
  };

  return {
    SessionStart: [hook('event.ts'), hook('board-context.ts')],
    PostToolUse: [{ matcher: AntigravityTools.EVENT_TOOLS.join('|'), hooks: [hook('event.ts')] }],
  };
};

type TParsedHooks = { ok: true; hooks: Record<string, unknown> } | { ok: false; reason: string };

const parseHooks = (opts: { text: string | undefined }): TParsedHooks => {
  if (opts.text === undefined || opts.text.trim() === '') {
    return { ok: true, hooks: {} };
  }

  try {
    const parsed: unknown = JSON.parse(opts.text);

    return RecordValue.isRecord(parsed)
      ? { ok: true, hooks: parsed }
      : { ok: false, reason: 'the hooks file is not a JSON object' };
  } catch (error) {
    return {
      ok: false,
      reason: `the hooks file is not JSON (${TextValue.messageOf({ error })})`,
    };
  }
};

/** A flat handler: a record with a `command` that is not empty. */
const isCommandHook = (opts: { item: unknown }): boolean => {
  return (
    RecordValue.isRecord(opts.item) &&
    typeof opts.item.command === 'string' &&
    opts.item.command !== ''
  );
};

/** A matcher group: a `matcher` string and a `hooks` list of command hooks. */
const isHookGroup = (opts: { item: unknown }): boolean => {
  return (
    RecordValue.isRecord(opts.item) &&
    typeof opts.item.matcher === 'string' &&
    Array.isArray(opts.item.hooks) &&
    opts.item.hooks.every((hook) => {
      return isCommandHook({ item: hook });
    })
  );
};

/** Why Antigravity would ignore the whole file, one line per bad entry; empty when every entry it reads is well formed. */
const problemsOf = (opts: {
  hooks: Record<string, unknown>;
  skip?: readonly string[];
}): string[] => {
  return Object.entries(opts.hooks).flatMap(([name, events]) => {
    if (opts.skip?.includes(name) === true || !RecordValue.isRecord(events)) {
      return [];
    }

    const flat = [...FLAT_EVENTS].flatMap((event) => {
      const items = events[event];

      return Array.isArray(items)
        ? items.flatMap((item, index) => {
            return isCommandHook({ item })
              ? []
              : [
                  `invalid hook "${name}": ${event}[${index}]: command hook must specify 'command' (${event} is a flat list of command hooks, not a matcher group)`,
                ];
          })
        : [];
    });
    const grouped = [...GROUPED_EVENTS].flatMap((event) => {
      const items = events[event];

      return Array.isArray(items)
        ? items.flatMap((item, index) => {
            return isHookGroup({ item })
              ? []
              : [
                  `invalid hook "${name}": ${event}[${index}]: a matcher group needs a 'matcher' and a 'hooks' list of command hooks (${event} is grouped)`,
                ];
          })
        : [];
    });

    return [...flat, ...grouped];
  });
};

type THooksMerge =
  | { ok: true; changed: boolean; text: string; problems: string[] }
  | { ok: false; reason: string };

export class GuardHook {
  /** The hooks file with VULCAN's entries in it, every other hook as the user wrote it and in its order; a rewritten file puts `vulcan-guards` and `vulcan-events` after them. */
  static merge(opts: {
    text: string | undefined;
    hooksFolder?: string | undefined;
    /** With `events.hooks.use`: the events entry is written; without it, one left by an earlier sync is taken out. */
    hasEvents?: boolean;
  }): THooksMerge {
    const parsed = parseHooks({ text: opts.text });

    if (!parsed.ok) {
      return parsed;
    }

    // Our entry is written whatever else the file holds, so it works the moment the owner mends the entry that makes agy ignore the file.
    const problems = problemsOf({ hooks: parsed.hooks, skip: OWN_KEYS });
    const { [EVENTS_HOOK_NAME]: before, ...others } = parsed.hooks;
    const events =
      opts.hasEvents === true ? eventsEntry({ hooksFolder: opts.hooksFolder }) : undefined;
    const entry = guardEntry({ hooksFolder: opts.hooksFolder });
    const changed =
      JSON.stringify(parsed.hooks[GUARD_HOOK_NAME]) !== JSON.stringify(entry) ||
      JSON.stringify(before) !== JSON.stringify(events);
    const wanted = {
      ...others,
      [GUARD_HOOK_NAME]: entry,
      ...(events === undefined ? {} : { [EVENTS_HOOK_NAME]: events }),
    };

    return { ok: true, changed, problems, text: `${JSON.stringify(wanted, null, 2)}\n` };
  }

  /**
   * What makes Antigravity ignore a hooks file that holds VULCAN's entry, per entry: a `SessionStart` or `Stop` item that is not a command
   * hook with a command. Only what was seen in a real run is checked. Empty for a file that is not JSON or has no entry of ours.
   */
  static problems(opts: { text: string }): string[] {
    const parsed = parseHooks({ text: opts.text });

    return parsed.ok &&
      OWN_KEYS.some((key) => {
        return Object.hasOwn(parsed.hooks, key);
      })
      ? problemsOf({ hooks: parsed.hooks })
      : [];
  }

  /** The hooks file without VULCAN's entries (the guards' and the events'); `text` is undefined when nothing else was in it. */
  static remove(opts: { text: string }): THooksRemoval {
    const parsed = parseHooks({ text: opts.text });

    if (!parsed.ok) {
      return parsed;
    }

    if (
      !OWN_KEYS.some((key) => {
        return Object.hasOwn(parsed.hooks, key);
      })
    ) {
      return { ok: true, outcome: RemoveOutcomes.ABSENT };
    }

    const others = Object.fromEntries(
      Object.entries(parsed.hooks).filter(([name]) => {
        return !OWN_KEYS.includes(name);
      }),
    );

    return {
      ok: true,
      outcome: RemoveOutcomes.REMOVED,
      text: Object.keys(others).length === 0 ? undefined : `${JSON.stringify(others, null, 2)}\n`,
    };
  }
}

type THooksRemoval =
  | { ok: true; outcome: typeof RemoveOutcomes.ABSENT }
  | { ok: true; outcome: typeof RemoveOutcomes.REMOVED; text: string | undefined }
  | { ok: false; reason: string };
