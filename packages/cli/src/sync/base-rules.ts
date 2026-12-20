import { StderrLogger } from '@venizia/vulcan-okf';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TextValue } from '../common/text.ts';
import { ManifestConstants, ProjectManifest } from '../manifest/index.ts';
import { RuleStore } from '../rules/index.ts';
import { BaseRuleChanges } from './common/index.ts';
import type { IBaseRuleChange } from './common/index.ts';

/**
 * The hashes the last sync recorded: those of the local manifest, else of the manifest of an earlier release (the first sync
 * after an upgrade still reports the rules that changed); none before a first sync or when it is unreadable.
 */
const readSyncedHashes = (opts: { root: string }): Record<string, unknown> => {
  const file = [ManifestConstants.FILE, ManifestConstants.LEGACY_FILE]
    .map((name) => {
      return join(opts.root, name);
    })
    .find((path) => {
      return existsSync(path);
    });

  if (file === undefined) {
    return {};
  }

  try {
    const manifest: { rules?: { base?: Record<string, unknown> } } = JSON.parse(
      readFileSync(file, 'utf8'),
    );

    return manifest.rules?.base ?? {};
  } catch (error) {
    StderrLogger.note(`[readSyncedHashes] ${file} | ${TextValue.messageOf({ error })}`);

    return {};
  }
};

export class BaseRulesDiff {
  /** V3: each base rule added, changed or removed since the last sync recorded in the manifest; a manifest keyed by the earlier IDs is read by the IDs the rules go by now. */
  static diff(opts: { root: string; packs?: string[] }): IBaseRuleChange[] {
    const synced = Object.fromEntries(
      Object.entries(readSyncedHashes(opts)).map(([id, hash]) => {
        return [RuleStore.canonicalOf({ id }), hash];
      }),
    );

    if (Object.keys(synced).length === 0) {
      return [];
    }

    const installed = ProjectManifest.buildBaseRuleHashes({ packs: opts.packs });
    const rows = RuleStore.read({ packs: opts.packs });
    const changes: IBaseRuleChange[] = [];

    const installedEntries = Object.entries(installed);

    for (const [id, hash] of installedEntries) {
      if (synced[id] === hash) {
        continue;
      }

      changes.push({
        id,
        change: synced[id] === undefined ? BaseRuleChanges.ADDED : BaseRuleChanges.CHANGED,
        text: RuleStore.textOf({ row: rows[id] }),
      });
    }

    const removedIds = Object.keys(synced).filter((syncedId) => {
      return installed[syncedId] === undefined;
    });

    for (const id of removedIds) {
      changes.push({
        id,
        change: BaseRuleChanges.REMOVED,
        text: '',
      });
    }

    return changes;
  }
}
