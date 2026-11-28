import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AgentExclude } from '../agents/index.ts';
import { BASE_DIRECTORY, GitAnswer } from '../common/index.ts';
import { LocalSettings } from '../common/local-settings.ts';
import { SyncActions, SyncConstants, SyncStatuses } from './common/index.ts';
import type { ISyncAction } from './common/index.ts';

export class ExcludePlan {
  static shippedSkillNames(): string[] {
    const directory = join(BASE_DIRECTORY, SyncConstants.SKILLS_DIRECTORY);

    return existsSync(directory)
      ? readdirSync(directory, { withFileTypes: true })
          .filter(
            (entry) =>
              entry.isDirectory() &&
              existsSync(join(directory, entry.name, SyncConstants.SKILL_FILE)),
          )
          .map((entry) => entry.name)
          .sort()
      : [];
  }

  /**
   * The files sync creates for the chosen agents, listed in this clone's `.git/info/exclude` (D1): the
   * choice is per developer, so a committed `.gitignore` would flip-flop. A re-run replaces the block, so
   * an agent that is no longer chosen drops out. A project below the git top level keeps its own block,
   * so it never replaces the block of the top level. Paths git tracks are not listed; outside a git
   * repository nothing is written.
   */
  static plan(opts: { root: string; agents: string[] }): ISyncAction[] {
    const location = GitAnswer.trimmed({
      root: opts.root,
      args: ['rev-parse', '--git-path', 'info/exclude'],
    });

    if (location === undefined || location === '') {
      return [];
    }

    // A project directory git already ignores (scratch under .agents/local/) needs no entries of its own.
    if (GitAnswer.trimmed({ root: opts.root, args: ['check-ignore', '-q', '.'] }) !== undefined) {
      return [];
    }

    const path = resolve(opts.root, location);
    const prefix =
      GitAnswer.trimmed({ root: opts.root, args: ['rev-parse', '--show-prefix'] }) ?? '';
    const ownTmp = LocalSettings.read({ root: opts.root }).tmp;
    const anchored = [
      ...AgentExclude.excludePathsOf({
        agents: opts.agents,
        skillNames: ExcludePlan.shippedSkillNames(),
      }),
      // The tmp folder this checkout names in its local file: its ignore line is this clone's, not the project's.
      ...(ownTmp === undefined
        ? []
        : [{ title: 'the tmp folder of this checkout, common.local.tmp', paths: [`/${ownTmp}/`] }]),
    ].map((group) => ({
      ...group,
      paths: group.paths.map((item) => `/${prefix}${item.slice(1)}`),
    }));
    const candidates = anchored
      .flatMap((group) => group.paths)
      .filter((item) => !item.endsWith('/'));
    const tracked = new Set(
      (
        GitAnswer.trimmed({
          root: opts.root,
          args: ['ls-files', '--', ...candidates.map((item) => item.slice(`/${prefix}`.length))],
        }) ?? ''
      )
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => `/${prefix}${line}`),
    );
    const groups = anchored
      .map((group) => ({ ...group, paths: group.paths.filter((item) => !tracked.has(item)) }))
      .filter((group) => group.paths.length > 0);
    const before = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const merged = AgentExclude.mergeBlock({
      text: before,
      block: AgentExclude.renderBlock({ groups, prefix }),
      prefix,
    });

    if (!merged.changed) {
      return [{ path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    return [SyncActions.write({ path, existing: before, content: merged.text })];
  }
}
