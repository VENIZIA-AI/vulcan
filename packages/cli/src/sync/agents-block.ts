import { BunFormatter, ContentsList } from '@venizia/vulcan-okf';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AtlasBlock, RulesBlock } from '../agents/index.ts';
import { ProjectLayout } from '../common/index.ts';
import type { TVulcanConfigOutput } from '../config/index.ts';
import { ProjectTmp } from '../hooks/project-tmp.ts';
import { ProjectManifest } from '../manifest/index.ts';
import { ProjectRules, RuleLayout, RulePacks, RuleSlots, RuleStore } from '../rules/index.ts';
import { SyncActions, SyncStatuses } from './common/index.ts';
import type { ISyncAction } from './common/index.ts';
import { SkillsBlock } from './skills-block.ts';

const AGENTS_FILE = 'AGENTS.md';

export class AgentsBlockPlan {
  /** A block as `bun fmt` formats it, so a project's formatter finds nothing to change in what sync wrote. */
  private static formatted(opts: { block: string; root: string }): string {
    return BunFormatter.format({ text: opts.block, file: AGENTS_FILE, root: opts.root });
  }

  /** The rules block of this project: the base rules and the project's own, the slot choices and the config's often-dropped list. */
  private static rulesBlockOf(opts: { root: string; config: TVulcanConfigOutput }): string {
    const rules = [...RuleStore.files(), ...ProjectRules.files({ root: opts.root })];

    return RulesBlock.render({
      rows: [
        ...Object.values(RuleStore.read({ packs: opts.config.packs })),
        ...ProjectRules.rowsOf({ root: opts.root }),
      ],
      packs: opts.config.packs.map((name) => {
        return {
          path: RulePacks.pathOf({ name }),
          name,
          ids: Object.keys(RulePacks.rowsOf({ name })),
        };
      }),
      slotLines: RulesBlock.slotLinesOf({
        slots: RuleSlots.read(),
        choices: RuleStore.canonicalChoices({ chosen: opts.config.rules }),
        command: ProjectLayout.VULCAN_COMMAND,
      }),
      ownRules: RuleLayout.documentOf({ root: opts.root }),
      tmp: ProjectTmp.configuredOf({ tmp: opts.config.local.tmp }),
      oftenDropped: [
        ...new Set(
          opts.config.digest.oftenDropped.map((id) => {
            return RuleStore.canonicalOf({ id, rules });
          }),
        ),
      ],
    });
  }

  /**
   * AGENTS.md with the Atlas, rules and skills blocks merged in, or undefined when AGENTS.md is absent. Every
   * project has the atlas server, and the blocks are what an agent that does not show the server's own text, or
   * that no session-start hook reaches, reads, so they do not wait for a per-machine file to exist.
   */
  static merged(opts: {
    root: string;
    config: TVulcanConfigOutput;
  }): { path: string; changed: boolean; text: string } | undefined {
    const path = join(opts.root, AGENTS_FILE);

    if (!existsSync(path)) {
      return undefined;
    }

    const original = readFileSync(path, 'utf8');
    const atlas = AtlasBlock.merge({
      text: original,
      block: AgentsBlockPlan.formatted({
        root: opts.root,
        block: AtlasBlock.render({
          project: ProjectManifest.projectNameOf(opts),
          sources: opts.config.atlas.sources.map((source) => {
            return source.name;
          }),
        }),
      }),
    });
    const rules = RulesBlock.merge({
      text: atlas.text,
      block: AgentsBlockPlan.formatted({
        root: opts.root,
        block: AgentsBlockPlan.rulesBlockOf(opts),
      }),
    });
    const skills = SkillsBlock.merge({
      text: rules.text,
      block: AgentsBlockPlan.formatted({ root: opts.root, block: SkillsBlock.render(opts) }),
    });

    // The blocks can make the file long, and a long agent-read file carries a contents list that `okf check --strict` wants fresh.
    const text = opts.config.okf.contents.files.some((pattern) => {
      return new Bun.Glob(pattern).match(AGENTS_FILE);
    })
      ? ContentsList.withContents({ text: skills.text })
      : skills.text;

    return { path, changed: text !== original, text };
  }

  /** The committed AGENTS.md carries the blocks for every agent, Claude included. */
  static plan(opts: { root: string; config: TVulcanConfigOutput }): ISyncAction[] {
    const merged = AgentsBlockPlan.merged(opts);

    if (merged === undefined) {
      return [];
    }

    if (!merged.changed) {
      return [{ path: merged.path, status: SyncStatuses.UNCHANGED, apply: SyncActions.noChange }];
    }

    return [
      {
        path: merged.path,
        status: SyncStatuses.REPLACED,
        note: 'Atlas, rules and skills blocks',
        apply: () => {
          return writeFileSync(merged.path, merged.text);
        },
      },
    ];
  }
}
