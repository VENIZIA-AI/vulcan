import { SkillCatalog, VersionFolders } from '@venizia/vulcan-atlas';
import { Glob } from 'bun';
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Fallback } from '../common/fallback.ts';
import { GitFiles } from '../common/git-files.ts';
import { BASE_DIRECTORY, ProjectFileReader, ProjectLayout } from '../common/index.ts';
import { ManifestConstants, ProjectManifest } from '../manifest/index.ts';
import {
  ProjectRules,
  RuleLayout,
  RulePacks,
  RuleParser,
  RuleSlots,
  RuleStore,
} from '../rules/index.ts';
import type { IRuleFile } from '../rules/index.ts';
import { SyncConstants, SyncPlanner, SyncStatuses } from '../sync/index.ts';
import { DoctorChecks, DoctorConstants } from './common/index.ts';
import type { ICheckContext, IViolation } from './common/index.ts';
import { Makefile } from './makefile.ts';
import { Violations } from './violations.ts';

/**
 * The project's Makefile and every file it includes, recursively, relative to the root. Includes
 * under node_modules are shipped (vulcan.mk), never project targets.
 */
const findProjectMakefiles = (opts: { root: string }): string[] => {
  const found: string[] = [];
  const pending = ['Makefile'];

  while (pending.length > 0) {
    const file = pending.shift() ?? '';

    if (found.includes(file) || !existsSync(join(opts.root, file))) {
      continue;
    }

    found.push(file);

    const includePatterns = Makefile.parseMakeIncludes({
      makefile: ProjectFileReader.text({ file: join(opts.root, file) }),
    });

    for (const pattern of includePatterns) {
      const matches = [...new Glob(pattern).scanSync({ cwd: opts.root, onlyFiles: true })].sort();

      pending.push(
        ...matches.filter((match) => {
          return !match.split('/').includes('node_modules');
        }),
      );
    }
  }

  return found;
};

/** The checks of what the VULCAN contract asks a project to hold: the required files, rules, skills, make targets, manifest and changelog folders. */
export class RuleChecks {
  static checkLayout(opts: ICheckContext): IViolation[] {
    const isOldLayout = RuleLayout.hasOldFile(opts);
    const hasRules = RuleLayout.hasTree(opts) || isOldLayout;
    const missing = [
      'AGENTS.md',
      ...(hasRules ? [] : [`${ProjectRules.FOLDER}/`]),
      opts.config.knowledge.bundle,
    ]
      .filter((path) => {
        return !existsSync(join(opts.root, path));
      })
      .map((path) => {
        return Violations.createViolation({
          check: DoctorChecks.LAYOUT,
          file: path,
          message: `missing - run '${ProjectLayout.VULCAN_COMMAND} project init'`,
        });
      });

    const ignored = GitFiles.ignored({ root: opts.root, paths: ProjectRules.treeFiles(opts) }).map(
      (path) => {
        return Violations.createViolation({
          check: DoctorChecks.LAYOUT,
          file: path,
          message: `git ignores this rule file, so it is never committed - add '!/${path.split('/').slice(0, 3).join('/')}/' to .gitignore (a 'build/' line catches the build group)`,
        });
      },
    );
    const agentsFile = join(opts.root, 'AGENTS.md');
    const staleRow =
      existsSync(agentsFile) &&
      ProjectFileReader.text({ file: agentsFile }).includes('base/rules.md')
        ? [
            Violations.createViolation({
              check: DoctorChecks.LAYOUT,
              file: 'AGENTS.md',
              message: `it names base/rules.md, which VULCAN no longer ships: point it at node_modules/@venizia/vulcan/base/rules/ (the codemod rules-tree rewrites the table rows, project sync the generated block)`,
            }),
          ]
        : [];

    return isOldLayout
      ? [
          ...missing,
          ...ignored,
          ...staleRow,
          Violations.createViolation({
            check: DoctorChecks.LAYOUT,
            file: ProjectRules.FILE,
            message: `the rules of the project are one file of tables, the layout before the rules tree, and the lookup does not read them - run '${ProjectLayout.VULCAN_COMMAND} config codemod rules-tree --write'`,
          }),
        ]
      : [...missing, ...ignored, ...staleRow];
  }

  /**
   * The base owns the `V-` namespace: a project defines its rules with bare IDs, and a `V-` ID in its
   * rules points at a base rule - one the base does not carry dangles.
   */
  static checkRuleIds(opts: ICheckContext): IViolation[] {
    const base = RuleStore.read({ packs: opts.config.packs });

    return RuleParser.parseBaseReferences({
      markdown: ProjectRules.textOf({ root: opts.root }),
    })
      .map((id) => {
        return { id, canonical: RuleStore.canonicalOf({ id }) };
      })
      .filter((rule) => {
        return base[rule.canonical] === undefined;
      })
      .map(({ id, canonical }) => {
        const pack = RulePacks.holderOf({ id: canonical });

        return Violations.createViolation({
          check: DoctorChecks.RULE_IDS,
          file: ProjectRules.pathOf({ root: opts.root }),
          message:
            pack === undefined
              ? `${id} is not a base rule - give the extension a bare ID`
              : `${id} is in the ${pack} pack - add '${pack}' to agent.packs in the config`,
        });
      });
  }

  /** A rule file that sync and doctor do not read, an ID two files hold, and an alias two rules hold or that is the ID of another rule. */
  static checkProjectRuleFiles(opts: ICheckContext): IViolation[] {
    const violationOf = (violation: { file: string; message: string }): IViolation => {
      return Violations.createViolation({ check: DoctorChecks.RULE_IDS, ...violation });
    };

    const files = ProjectRules.treeFiles(opts);
    const rules = ProjectRules.files(opts);

    return [
      ...ProjectRules.strayFiles(opts).map((file) => {
        return violationOf({
          file,
          message: `its name is no rule ID, so project sync and doctor do not read it - name it <ID>.md after its own id (W-01 or C10-001), or move it out of ${ProjectRules.FOLDER}/`,
        });
      }),
      ...rules.flatMap((rule, index) => {
        const first = rules.findIndex((other) => {
          return other.id === rule.id;
        });
        const shared = rule.aliases.flatMap((alias) => {
          const holder = rules.findIndex((other) => {
            return other.id !== rule.id && other.aliases.includes(alias);
          });

          return holder === -1 || holder > index
            ? []
            : [`its alias ${alias} is also on ${files[holder]} - keep it on one rule`];
        });
        const taken = rule.aliases.filter((alias) => {
          return (
            alias !== rule.id &&
            rules.some((other) => {
              return other.id === alias;
            })
          );
        });

        return [
          ...(first === index
            ? []
            : [`${rule.id} is also in ${files[first]} - keep one file for each rule ID`]),
          ...shared,
          ...taken.map((alias) => {
            return `its alias ${alias} is the ID of another rule - remove the alias`;
          }),
        ].map((message) => {
          return violationOf({ file: files[index] ?? ProjectRules.FOLDER, message });
        });
      }),
    ];
  }

  /** A warning for each rule ID the config writes in an earlier form: `rules`, `digest.oftenDropped` and `guard.writes.commands`; it still works, and the line says the ID to write. */
  static checkConfigRuleAliases(opts: {
    /** The project whose own rules list aliases too; left out, only `rules` is read. */
    root?: string;
    configFile: string;
    config: {
      rules: Record<string, string>;
      digest: { oftenDropped: string[] };
      guard: { writes: { commands: { rule: string }[] } };
    };
    rules?: IRuleFile[];
  }): IViolation[] {
    const keys: [string, string[]][] = [
      ['rules', Object.keys(opts.config.rules)],
      ['digest.oftenDropped', opts.config.digest.oftenDropped],
      [
        'guard.writes.commands',
        opts.config.guard.writes.commands.map((command) => {
          return command.rule;
        }),
      ],
    ];

    const rules = opts.rules ?? [
      ...RuleStore.files(),
      ...(opts.root === undefined ? [] : ProjectRules.files({ root: opts.root })),
    ];

    return keys.flatMap(([key, ids]) => {
      const aliases = RuleStore.aliasesIn({ ids, rules });

      return aliases.map((alias, index) => {
        const isRules = key === 'rules';
        const later = aliases.slice(index + 1).find((other) => {
          return other.canonical === alias.canonical;
        });
        const message =
          isRules && opts.config.rules[alias.canonical] !== undefined
            ? `${key}: ${alias.id} is ignored - ${alias.canonical} is set; remove ${alias.id}`
            : isRules && later !== undefined
              ? `${key}: ${alias.id} is ignored - ${later.id} names ${alias.canonical} too; remove ${alias.id}`
              : `${key}: ${alias.id} is now ${alias.canonical} - write the new ID`;

        return Violations.createViolation({
          check: DoctorChecks.RULE_IDS,
          file: opts.configFile,
          message,
        });
      });
    });
  }

  static checkRuleSlots(opts: ICheckContext): IViolation[] {
    const slots = RuleSlots.read();
    const violations: IViolation[] = [];

    const slotEntries = Object.entries(slots);
    const chosen = RuleStore.canonicalChoices({ chosen: opts.config.rules });

    for (const [id, slot] of slotEntries) {
      const choice = chosen[id];
      const options = Object.keys(slot.options).join(' | ');

      if (choice === undefined) {
        violations.push(
          Violations.createViolation({
            check: DoctorChecks.RULE_SLOTS,
            file: opts.configFile,
            message: `${id} needs a choice: rules: { '${id}': ${options} }`,
          }),
        );
        continue;
      }

      if (slot.options[choice] === undefined) {
        violations.push(
          Violations.createViolation({
            check: DoctorChecks.RULE_SLOTS,
            file: opts.configFile,
            message: `${id}: '${choice}' is not an option (${options})`,
          }),
        );
      }
    }

    const unknownRuleIds = Object.keys(chosen).filter((ruleId) => {
      return slots[ruleId] === undefined;
    });

    for (const id of unknownRuleIds) {
      violations.push(
        Violations.createViolation({
          check: DoctorChecks.RULE_SLOTS,
          file: opts.configFile,
          message: `${id} is not a slot - only ${Object.keys(slots).join(', ')} take a choice`,
        }),
      );
    }

    return violations;
  }

  static checkSkills(opts: ICheckContext): IViolation[] {
    const shipped = new Set(
      Violations.listDirectories({ directory: join(BASE_DIRECTORY, 'skills') }),
    );

    const prefix = SyncConstants.SHIPPED_SKILL_PREFIX;

    return Violations.listDirectories({ directory: join(opts.root, '.agents', 'skills') })
      .filter((name) => {
        return name.startsWith(prefix);
      })
      .map((name) => {
        return Violations.createViolation({
          check: DoctorChecks.SKILLS,
          file: `.agents/skills/${name}`,
          message: `'${name}' ${shipped.has(name) ? 'is a shipped skill' : `takes the '${prefix}' prefix of shipped skills`} - rename the project skill, for example to '${ProjectManifest.projectNameOf({ root: opts.root, config: opts.config })}-${name.slice(prefix.length) || 'skill'}'`,
        });
      });
  }

  static checkMake(opts: ICheckContext): IViolation[] {
    const makefile = ProjectFileReader.text({ file: join(opts.root, 'Makefile') });
    const violations: IViolation[] = [];

    if (!DoctorConstants.MAKE_INCLUDE_PATTERN.test(makefile)) {
      violations.push(
        Violations.createViolation({
          check: DoctorChecks.MAKE,
          file: 'Makefile',
          message: `add: ${ProjectLayout.MAKE_INCLUDE_LINE}`,
        }),
      );
    }

    const shipped = new Set(
      Makefile.parseMakeTargets({
        makefile: ProjectFileReader.text({ file: join(BASE_DIRECTORY, 'make', 'vulcan.mk') }),
      }),
    );

    const makefiles = findProjectMakefiles({ root: opts.root });

    for (const file of makefiles) {
      const targets = Makefile.parseMakeTargets({
        makefile: ProjectFileReader.text({ file: join(opts.root, file) }),
      });

      const shippedTargets = targets.filter((name) => {
        return shipped.has(name);
      });

      for (const target of shippedTargets) {
        violations.push(
          Violations.createViolation({
            check: DoctorChecks.MAKE,
            file,
            message: `'${target}' is a shipped target - give the project target another name`,
          }),
        );
      }
    }

    return violations;
  }

  /**
   * C1: the committed manifest is what the config renders - atlas reads the file, never the config.
   * A hand-edited one, or one without the `$generated` note, is not.
   */
  static checkManifest(opts: ICheckContext): IViolation[] {
    return SyncPlanner.planManifest({ root: opts.root, config: opts.config })
      .filter((action) => {
        // SKIPPED is the note of a folder that is not a repository: its pair is left on purpose, so doctor has nothing to ask.
        return action.status !== SyncStatuses.UNCHANGED && action.status !== SyncStatuses.SKIPPED;
      })
      .map((action) => {
        const file = relative(opts.root, action.path);
        const sync = `run '${ProjectLayout.VULCAN_COMMAND} project sync'`;
        const isCommitted = file !== ManifestConstants.FILE;
        const fix = isCommitted ? `${sync} and commit it` : sync;
        const temporary =
          file === ManifestConstants.LEGACY_FILE
            ? ' (a temporary copy of the descriptor for atlas of 0.5.0-6 and before, removed in a later release)'
            : '';

        if (action.status === SyncStatuses.REMOVED) {
          return Violations.createViolation({
            check: DoctorChecks.MANIFEST,
            file,
            message: `left from an earlier sync: a repository that publishes no package has no descriptor - ${sync}, which deletes it`,
          });
        }

        return Violations.createViolation({
          check: DoctorChecks.MANIFEST,
          file,
          message:
            action.status === SyncStatuses.CREATED
              ? `missing${temporary} - ${fix}`
              : `stale against the config, or edited by hand${temporary} - the manifest is generated, never edit it: edit .configs/vulcan.config.* and ${fix}`,
        });
      });
  }

  /**
   * The changelog folders `changelogs/<X.Y.Z>/` are read by the atlas of VULCAN `CHANGELOG_FOLDERS_FROM` and later;
   * an older one ignores them and answers with no changelog at all. A project that holds a folder with a `log.md`
   * and has an older vulcan installed is told which to install. The version is compared whole: a prerelease of
   * the line before the one that carries the reader still ignores the folders.
   */
  static checkChangelogFolders(opts: ICheckContext): IViolation[] {
    const { changelogs } = opts.config.knowledge;

    if (changelogs === undefined) {
      return [];
    }

    const directory = resolve(opts.root, changelogs);
    const hasFolder =
      existsSync(directory) &&
      readdirSync(directory).some((name) => {
        return VersionFolders.isName({ name }) && existsSync(join(directory, name, 'log.md'));
      });
    const installedAt = join(opts.root, 'node_modules', '@venizia', 'vulcan');
    const installed = ProjectFileReader.jsonObject({
      file: join(installedAt, 'package.json'),
    })?.['version'];

    if (!hasFolder || typeof installed !== 'string') {
      return [];
    }

    // VULCAN's own repository links its workspace package there: that is the source of this project, not an older release.
    // A link that does not resolve is judged by the version it names.
    const isOwnSource = Fallback.of({
      read: () => {
        const real = realpathSync(installedAt);
        const fromRoot = relative(realpathSync(opts.root), real);

        return (
          !isAbsolute(fromRoot) &&
          !fromRoot.startsWith('..') &&
          !fromRoot.split(sep).includes('node_modules')
        );
      },
      orElse: false,
    });

    if (isOwnSource) {
      return [];
    }

    return Bun.semver.order(installed, DoctorConstants.CHANGELOG_FOLDERS_FROM) >= 0
      ? []
      : [
          Violations.createViolation({
            check: DoctorChecks.CHANGELOG_FOLDERS,
            file: changelogs,
            message: `holds version folders, but the installed @venizia/vulcan is ${installed}: its atlas ignores them. Install ${DoctorConstants.CHANGELOG_FOLDERS_FROM} or later`,
          }),
        ];
  }

  /** A skill with no "Use when" part gives the atlas server's instructions nothing to say when to load it: a warning, never a failure. */
  static checkSkillTriggers(opts: ICheckContext): IViolation[] {
    return SkillCatalog.catalogOf({ root: opts.root })
      .filter((entry) => {
        return !SkillCatalog.triggerOf({ description: entry.description }).hasUseWhen;
      })
      .map((entry) => {
        return Violations.createViolation({
          check: DoctorChecks.SKILLS,
          file: entry.source === 'project' ? `.agents/skills/${entry.name}/SKILL.md` : entry.name,
          message: `'${entry.name}' has no "Use when" part in its description - atlas cannot say when to load it`,
        });
      });
  }
}
