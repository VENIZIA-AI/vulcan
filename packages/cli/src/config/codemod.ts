import { TypeScriptCompiler } from '@venizia/vulcan-atlas';
import { CodemodConstants, ConfigKeyOrder } from './common/index.ts';
import type { IFileChange, TCodemodResult } from './common/index.ts';
import { CodemodItemReader } from './codemod-items.ts';
import { CodemodLossReader } from './codemod-loss.ts';
import { CodemodOutputBuilder } from './codemod-output.ts';
import { ConfigFormat } from './format.ts';
import type { TTypeScript } from './format.ts';
import { ConfigTypeRewriter } from './config-types-rewrite.ts';

/**
 * The seven-group shape of a config file, from the flat one (the codemod `config-groups` of `vulcan config codemod`). The file is
 * read as text with TypeScript and never run: every value, comment and import stays as written; the properties move into their
 * groups, in the order of `ConfigKeyOrder`. With `split`, each group becomes a module `.configs/vulcan/<group>.mts` that the config
 * composes, and the modules of the old split are folded into them. A file the codemod cannot move without losing something is
 * refused with the reason, and nothing is written.
 */
export class ConfigCodemod {
  static readonly NAME = 'config-groups';

  static run(opts: {
    root: string;
    /** The text of a file by path relative to `root`, or `undefined` when it is not there. */
    read: (path: string) => string | undefined;
    split?: boolean;
  }): TCodemodResult {
    const text = opts.read(CodemodConstants.CONFIG_PATH);

    if (text === undefined) {
      return {
        ok: true,
        changes: [],
        notes: [`no ${CodemodConstants.CONFIG_PATH}: nothing to do`],
      };
    }

    const typescript = TypeScriptCompiler.load({ from: opts.root });
    const source = typescript.createSourceFile(
      CodemodConstants.CONFIG_PATH,
      text,
      typescript.ScriptTarget.Latest,
      true,
      typescript.ScriptKind.TS,
    );
    const found = ConfigFormat.findObject({ typescript, source });

    if ('reason' in found) {
      return { ok: false, reason: found.reason };
    }

    const keys: string[] = [];
    let boardKeys: string[] = [];

    for (const property of found.object.properties) {
      const key = ConfigFormat.keyOf({ typescript, property });

      if (typeof key !== 'string') {
        return { ok: false, reason: key.reason };
      }

      keys.push(key);

      if (
        key === 'board' &&
        typescript.isPropertyAssignment(property) &&
        typescript.isObjectLiteralExpression(property.initializer)
      ) {
        const inner: string[] = [];

        for (const member of property.initializer.properties) {
          const innerKey = ConfigFormat.keyOf({ typescript, property: member });

          // A spread is not a key the conversion would move: a board whose other keys are grouped stays grouped.
          if (typeof innerKey === 'string') {
            inner.push(innerKey);
          }
        }

        boardKeys = inner;
      }
    }

    if (keys.length === 0) {
      return { ok: true, changes: [], notes: ['the config has no key: nothing to do'] };
    }

    const isFlat = ConfigKeyOrder.isFlatShape({ keys, boardKeys });

    // Decided from the keys alone: a grouped file is not cut, so its layout cannot refuse it.
    if (!isFlat && opts.split !== true) {
      return { ok: true, changes: [], notes: ['the config is in groups already: nothing to do'] };
    }

    const cut = ConfigFormat.cut({ typescript, source, object: found.object, keys });

    if ('reason' in cut) {
      return { ok: false, reason: cut.reason };
    }

    const context = { typescript, source, object: found.object, keys, segments: cut.segments };

    const items = isFlat
      ? CodemodItemReader.itemsOfFlat(context)
      : CodemodItemReader.itemsOfGrouped(context);

    if ('reason' in items) {
      return { ok: false, reason: items.reason };
    }

    const result =
      opts.split === true
        ? CodemodOutputBuilder.splitOutput({ opts, typescript, source, items: items.items })
        : CodemodOutputBuilder.singleOutput({
            opts,
            typescript,
            source,
            items: items.items,
            prefix: cut.prefix,
            suffix: cut.suffix,
          });

    const planned = result.ok
      ? ConfigCodemod.withTypeNames({ typescript, result, read: opts.read })
      : result;

    if (!planned.ok) {
      return planned;
    }

    const broken = ConfigCodemod.syntaxRefusal({ typescript, text, changes: planned.changes });

    if (broken !== undefined) {
      return { ok: false, reason: broken };
    }

    const loss = CodemodLossReader.reasonOf({
      typescript,
      read: opts.read,
      changes: planned.changes,
    });

    return loss === undefined ? planned : { ok: false, reason: loss };
  }

  /** Why a planned file must not be written: the config already has a syntax error, or the file would have one. */
  private static syntaxRefusal(opts: {
    typescript: TTypeScript;
    text: string;
    changes: IFileChange[];
  }): string | undefined {
    const { typescript } = opts;

    for (const change of opts.changes) {
      const planned =
        change.text === undefined
          ? undefined
          : ConfigFormat.syntaxErrorOf({ typescript, text: change.text, fileName: change.path });

      if (planned === undefined) {
        continue;
      }

      const own = ConfigFormat.syntaxErrorOf({
        typescript,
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
  private static withTypeNames(opts: {
    typescript: TTypeScript;
    result: Extract<TCodemodResult, { ok: true }>;
    read: (path: string) => string | undefined;
  }): TCodemodResult {
    const { typescript, result } = opts;
    const written = new Set(result.changes.map((change) => change.path));
    const config = result.changes.find((change) => change.path === CodemodConstants.CONFIG_PATH);
    const kept = CodemodOutputBuilder.moduleFiles({
      typescript,
      source: typescript.createSourceFile(
        CodemodConstants.CONFIG_PATH,
        config?.text ?? '',
        typescript.ScriptTarget.Latest,
        true,
        typescript.ScriptKind.TS,
      ),
      read: opts.read,
    }).filter((path) => !written.has(path));
    const notes = [...result.notes];
    const renamed = [
      ...result.changes,
      ...kept.map((path) => ({ path, text: opts.read(path) })),
    ].flatMap((change) => {
      if (change.text === undefined) {
        return written.has(change.path) ? [change] : [];
      }

      const rewrite = ConfigTypeRewriter.rewrite({
        typescript,
        path: change.path,
        text: change.text,
      });

      const changed = rewrite.text === change.text ? '' : CodemodConstants.LINE_BEFORE_RUN;
      const suffix = written.has(change.path) ? CodemodConstants.LINE_OF_PLANNED : changed;

      notes.push(...rewrite.notes.map((note) => `${note}${suffix}`));

      if (written.has(change.path)) {
        return [{ path: change.path, text: rewrite.text }];
      }

      if (rewrite.text === change.text) {
        return [];
      }

      notes.push(`${change.path}: its type names are the new ones`);

      return [{ path: change.path, text: rewrite.text }];
    });

    return { ok: true, changes: renamed, notes };
  }
}
