import type { SourceFile } from 'typescript/ast';
import { CodemodItemReader } from './codemod-items.ts';
import { CodemodLossReader } from './codemod-loss.ts';
import { CodemodOutputBuilder } from './codemod-output.ts';
import { CodemodConstants, ConfigKeyOrder } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { ConfigTypeRewriter } from './config-types-rewrite.ts';
import { ConfigFormat } from './format.ts';

/**
 * The seven-group shape of a config file, from the flat one (the codemod `config-groups` of `vulcan config codemod`). The file is
 * read as text with TypeScript and never run: every value, comment and import stays as written; the properties move into their
 * groups, in the order of `ConfigKeyOrder`. With `split`, each group becomes a module `.configs/vulcan/<group>.mts` that the config
 * composes, and the modules of the old split are folded into them. A file the codemod cannot move without losing something is
 * refused with the reason, and nothing is written.
 */
export class ConfigCodemod {
  static readonly NAME = 'config-groups';

  static async run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    split?: boolean;
  }): Promise<TCodemodResult> {
    const text = opts.read(CodemodConstants.CONFIG_PATH);

    if (text === undefined) {
      return {
        ok: true,
        changes: [],
        notes: [`no ${CodemodConstants.CONFIG_PATH}: nothing to do`],
      };
    }

    const stage = await ConfigFormat.parse({
      path: CodemodConstants.CONFIG_PATH,
      text,
      use: (source) => {
        return ConfigCodemod.planOf({ source, options: opts });
      },
    });
    const { result } = stage;

    if (stage.isFinal || !result.ok) {
      return result;
    }

    const planned = await ConfigCodemod.withTypeNames({ result, read: opts.read });

    if (!planned.ok) {
      return planned;
    }

    const broken = await ConfigCodemod.syntaxRefusal({ text, changes: planned.changes });

    if (broken !== undefined) {
      return { ok: false, reason: broken };
    }

    const loss = await CodemodLossReader.reasonOf({
      read: opts.read,
      changes: planned.changes,
    });

    return loss === undefined ? planned : { ok: false, reason: loss };
  }

  /**
   * The output the codemod plans for the config, read from its tree: a result that is final (a refusal, or nothing to do), or one
   * that still takes the type names and the checks.
   */
  private static async planOf(opts: {
    source: SourceFile;
    options: { read: (path: string) => string | undefined; split?: boolean };
  }): Promise<{ isFinal: boolean; result: TCodemodResult }> {
    const { source, options } = opts;

    const found = ConfigFormat.findObject({ source });

    if ('reason' in found) {
      return { isFinal: true, result: { ok: false, reason: found.reason } };
    }

    const keys: string[] = [];

    for (const property of found.object.properties) {
      const key = ConfigFormat.keyOf({ property });

      if (typeof key !== 'string') {
        return { isFinal: true, result: { ok: false, reason: key.reason } };
      }

      keys.push(key);
    }

    if (keys.length === 0) {
      return {
        isFinal: true,
        result: { ok: true, changes: [], notes: ['the config has no key: nothing to do'] },
      };
    }

    const isFlat = ConfigKeyOrder.isFlatShape({
      keys,
      boardKeys: ConfigFormat.boardKeysOf({ object: found.object }),
    });

    // Decided from the keys alone: a grouped file is not cut, so its layout cannot refuse it.
    if (!isFlat && options.split !== true) {
      return {
        isFinal: true,
        result: {
          ok: true,
          changes: [],
          notes: ['the config is in groups already: nothing to do'],
        },
      };
    }

    const cut = ConfigFormat.cut({ source, object: found.object, keys });

    if ('reason' in cut) {
      return { isFinal: true, result: { ok: false, reason: cut.reason } };
    }

    const context = { source, object: found.object, keys, segments: cut.segments };

    const items = isFlat
      ? CodemodItemReader.itemsOfFlat(context)
      : CodemodItemReader.itemsOfGrouped(context);

    if ('reason' in items) {
      return { isFinal: true, result: { ok: false, reason: items.reason } };
    }

    const output =
      options.split === true
        ? CodemodOutputBuilder.splitOutput({ opts: options, source, items: items.items })
        : CodemodOutputBuilder.singleOutput({
            opts: options,
            source,
            items: items.items,
            prefix: cut.prefix,
            suffix: cut.suffix,
          });
    const result = await output;

    return { isFinal: false, result };
  }

  /** Why a planned file must not be written: the config already has a syntax error, or the file would have one. */
  private static async syntaxRefusal(opts: {
    text: string;
    changes: IFileChange[];
  }): Promise<string | undefined> {
    for (const change of opts.changes) {
      if (change.text === undefined) {
        continue;
      }

      const planned = await ConfigFormat.syntaxErrorOf({
        text: change.text,
        fileName: change.path,
      });

      if (planned === undefined) {
        continue;
      }

      const own = await ConfigFormat.syntaxErrorOf({
        text: opts.text,
        fileName: CodemodConstants.CONFIG_PATH,
      });

      return own === undefined
        ? `${change.path} would have a syntax error (line ${planned.line} of the planned file): fix the config by hand (a comment before a comma?), then run the codemod again`
        : `${CodemodConstants.CONFIG_PATH} line ${own.line}: a syntax error: fix it, then run the codemod again`;
    }

    return undefined;
  }

  /** The result with the type names of this release: in every file it writes, and in the modules it keeps. */
  private static async withTypeNames(opts: {
    result: Extract<TCodemodResult, { ok: true }>;
    read: (path: string) => string | undefined;
  }): Promise<TCodemodResult> {
    const { result } = opts;
    const written = new Set(
      result.changes.map((change) => {
        return change.path;
      }),
    );
    const config = result.changes.find((change) => {
      return change.path === CodemodConstants.CONFIG_PATH;
    });
    const reached = await ConfigFormat.parse({
      path: CodemodConstants.CONFIG_PATH,
      text: config?.text ?? '',
      use: (source) => {
        return CodemodOutputBuilder.moduleFiles({ source, read: opts.read });
      },
    });
    const kept = reached.filter((path) => {
      return !written.has(path);
    });
    const notes = [...result.notes];
    const renamed: IFileChange[] = [];

    const candidates = [
      ...result.changes,
      ...kept.map((path) => {
        return { path, text: opts.read(path) };
      }),
    ];

    for (const change of candidates) {
      if (change.text === undefined) {
        if (written.has(change.path)) {
          renamed.push(change);
        }

        continue;
      }

      const rewrite = await ConfigTypeRewriter.rewrite({
        path: change.path,
        text: change.text,
      });

      const changed = rewrite.text === change.text ? '' : CodemodConstants.LINE_BEFORE_RUN;
      const suffix = written.has(change.path) ? CodemodConstants.LINE_OF_PLANNED : changed;

      notes.push(
        ...rewrite.notes.map((note) => {
          return `${note}${suffix}`;
        }),
      );

      if (written.has(change.path)) {
        renamed.push({ path: change.path, text: rewrite.text });
        continue;
      }

      if (rewrite.text === change.text) {
        continue;
      }

      notes.push(`${change.path}: its type names are the new ones`);
      renamed.push({ path: change.path, text: rewrite.text });
    }

    return { ok: true, changes: renamed, notes };
  }
}
