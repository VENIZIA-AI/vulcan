import { RecordValue } from '../common/record.ts';
import { LoaderEnvironment } from '../hooks/loader-environment.ts';
import { RemoveOutcomes } from './common/index.ts';
import { TextValue } from '../common/text.ts';
import { GuardWrapper } from './guard-wrapper.ts';
import { HooksFolder } from './hooks-folder.ts';

/** The key of VULCAN's entry in Antigravity's hooks file: the file maps a hook name to its events. */
export const GUARD_HOOK_NAME = 'vulcan-guards';

/**
 * The Antigravity tools the guards cover, as a matcher (a regular expression over the tool name). `write_file` and `edit_file` are the
 * file tools of agy 1.5.25 (their path is `args.Path`); the other three are the names of the 1.4 builds, kept for them.
 */
const GUARD_MATCHER =
  'run_command|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content';

/**
 * The events whose hooks Antigravity reads as a flat list of command hooks, not as matcher groups: a group there makes agy
 * ignore the whole hooks file without a word (seen on agy 1.5.25: "SessionStart[0]: command hook must specify 'command'").
 */
const FLAT_EVENTS: ReadonlySet<string> = new Set(['SessionStart', 'Stop']);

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

const unavailableOf = (opts: { hooksFolder: string | undefined }): string =>
  JSON.stringify({
    decision: 'deny',
    reason: GuardWrapper.unavailableText({
      entry: `the ${GUARD_HOOK_NAME} entry`,
      hooksFolder: opts.hooksFolder,
    }),
  });

/**
 * The hook command. Antigravity runs it from the folder of the hooks file (`.agents`), so the install is
 * `../node_modules`. A missing package or bun denies every call but a repair line (the shell tool running `bun install` or
 * `vulcan project sync`), so a project without the guards is never an open one; a script that started and crashed asks, or denies
 * where every ask is held.
 */
const guardCommand = (opts: { hooksFolder: string | undefined }): string =>
  [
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

/** What the entry holds: one PreToolUse hook on the tools the guards cover. */
const guardEntry = (opts: { hooksFolder: string | undefined }): Record<string, unknown> => ({
  PreToolUse: [
    {
      matcher: GUARD_MATCHER,
      hooks: [
        {
          type: 'command',
          command: HooksFolder.rewrite({ text: guardCommand(opts), hooksFolder: opts.hooksFolder }),
          timeout: 60,
        },
      ],
    },
  ],
});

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

/** Why Antigravity would ignore the whole file, one line per bad entry; empty when every entry it reads is well formed. */
const problemsOf = (opts: { hooks: Record<string, unknown>; skip?: string }): string[] =>
  Object.entries(opts.hooks).flatMap(([name, events]) => {
    if (name === opts.skip || !RecordValue.isRecord(events)) {
      return [];
    }

    return [...FLAT_EVENTS].flatMap((event) => {
      const items = events[event];

      return Array.isArray(items)
        ? items.flatMap((item, index) =>
            RecordValue.isRecord(item) && typeof item.command === 'string'
              ? []
              : [
                  `invalid hook "${name}": ${event}[${index}]: command hook must specify 'command' (${event} is a flat list of command hooks, not a matcher group)`,
                ],
          )
        : [];
    });
  });

type THooksMerge = { ok: true; changed: boolean; text: string } | { ok: false; reason: string };

export class GuardHook {
  /** The hooks file with VULCAN's entry in it, every other hook as the user wrote it. */
  static merge(opts: { text: string | undefined; hooksFolder?: string | undefined }): THooksMerge {
    const parsed = parseHooks({ text: opts.text });

    if (!parsed.ok) {
      return parsed;
    }

    const broken = problemsOf({ hooks: parsed.hooks, skip: GUARD_HOOK_NAME });

    // Antigravity ignores the whole file for one entry it cannot read, ours included: say so instead of writing a dead entry.
    if (broken.length > 0) {
      return {
        ok: false,
        reason: `Antigravity would ignore this hooks file: ${broken.join('; ')}`,
      };
    }

    const entry = guardEntry({ hooksFolder: opts.hooksFolder });
    const changed = JSON.stringify(parsed.hooks[GUARD_HOOK_NAME]) !== JSON.stringify(entry);

    return {
      ok: true,
      changed,
      text: `${JSON.stringify({ ...parsed.hooks, [GUARD_HOOK_NAME]: entry }, null, 2)}\n`,
    };
  }

  /**
   * What makes Antigravity ignore the whole hooks file, per entry: a `SessionStart` or `Stop` item that is not a command hook.
   * Only what was seen in a real run is checked. Empty for a file that is not JSON (`merge` reports that) or has none.
   */
  static problems(opts: { text: string }): string[] {
    const parsed = parseHooks({ text: opts.text });

    return parsed.ok ? problemsOf({ hooks: parsed.hooks }) : [];
  }

  /** The hooks file without VULCAN's entry; `text` is undefined when nothing else was in it. */
  static remove(opts: { text: string }): THooksRemoval {
    const parsed = parseHooks({ text: opts.text });

    if (!parsed.ok) {
      return parsed;
    }

    if (!Object.hasOwn(parsed.hooks, GUARD_HOOK_NAME)) {
      return { ok: true, outcome: RemoveOutcomes.ABSENT };
    }

    const others = Object.fromEntries(
      Object.entries(parsed.hooks).filter(([name]) => name !== GUARD_HOOK_NAME),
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
