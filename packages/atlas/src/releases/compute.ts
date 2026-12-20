import { VersionFolders } from '#src/changelogs/version-folder';
import { AtlasGit, AtlasTimeouts } from '#src/common/constants';
import { PackageMap } from '#src/common/package-map';
import { DirectoryPath } from '#src/common/paths';
import type { IAtlasProject } from '#src/common/project-config';
import { TextValue } from '#src/common/text';
import { CorpusFrontmatter } from '#src/corpus/frontmatter';
import { BreakingBadge } from '#src/migrations/badges';
import { MigrationSchema } from '#src/migrations/schema';
import { VulcanError } from '@venizia/vulcan-okf';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { IChangelogRecord, IReleaseRecord, IReleaseTable } from './common/index.ts';
import { FolderRecords } from './folder-records.ts';
import { ReleaseTemplate } from './template.ts';

const SHORT_SHA_LENGTH = 8;

const GIT_BUFFER = 256 * 1024 * 1024;

/** An uncommitted changelog sorts after every committed release - inside the newest window. */
const UNCOMMITTED_POSITION = Number.MAX_SAFE_INTEGER;

const DATE_PREFIX_PATTERN = /^(\d{4}-\d{2}-\d{2})-/;

const BADGE_TEXT_PATTERN = /<Badge[^>]*\stext="([^"]*)"/;

/** `'<npm name>@<version>'` - a scoped name has its own `@`, so the version is after the last one. */
const RELEASE_OVERRIDE_PATTERN = /^(.+)@([^@]+)$/;

const git = (opts: { root: string; args: string[] }): string => {
  const result = spawnSync('git', opts.args, {
    cwd: opts.root,
    encoding: 'utf8',
    maxBuffer: GIT_BUFFER,
    timeout: AtlasTimeouts.LOCAL_GIT_MS,
    killSignal: 'SIGKILL',
    env: AtlasGit.buildEnvironment(),
  });

  if (result.status !== 0) {
    throw VulcanError.of({
      message: `[ReleaseCompute.compute] git ${opts.args[0]} exited ${result.status}\n${result.stderr ?? ''}`,
    });
  }

  return result.stdout ?? '';
};

/** Whether `root` is the top of a git repository - a directory nested in another repository is not. */
const isRepositoryRoot = (opts: { root: string }): boolean => {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: opts.root,
    encoding: 'utf8',
    timeout: AtlasTimeouts.LOCAL_GIT_MS,
    killSignal: 'SIGKILL',
    env: AtlasGit.buildEnvironment(),
  });

  return result.status === 0 && realpathSync(result.stdout.trim()) === realpathSync(opts.root);
};

/** A repository with no commit yet has no HEAD, so no history: nothing was released. */
const hasCommits = (opts: { root: string }): boolean => {
  return (
    spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], {
      cwd: opts.root,
      timeout: AtlasTimeouts.LOCAL_GIT_MS,
      killSignal: 'SIGKILL',
      env: AtlasGit.buildEnvironment(),
    }).status === 0
  );
};

/**
 * Every commit of HEAD's history mapped to a position on the first-parent line, oldest first. A
 * commit off that line (a release tagged on a branch merged later) takes the position of the
 * first-parent merge that brought it in - never the end of history.
 */
const positionsOf = (opts: { root: string }): Map<string, number> => {
  const line = git({ root: opts.root, args: ['rev-list', '--first-parent', '--reverse', 'HEAD'] })
    .split('\n')
    .filter((hash) => {
      return hash.length > 0;
    });
  const parents = new Map(
    git({ root: opts.root, args: ['log', '--format=%H %P', 'HEAD'] })
      .split('\n')
      .filter((entry) => {
        return entry.length > 0;
      })
      .map((entry) => {
        const [hash, ...rest] = entry.split(' ');

        return [hash, rest] as const;
      }),
  );
  const positions = new Map(
    line.map((hash, index) => {
      return [hash, index];
    }),
  );

  line.forEach((merge, index) => {
    const pending = (parents.get(merge) ?? []).slice(1);

    while (pending.length > 0) {
      const commit = pending.pop();

      if (commit === undefined || positions.has(commit)) {
        continue;
      }

      positions.set(commit, index);
      pending.push(...(parents.get(commit) ?? []));
    }
  });

  return positions;
};

/**
 * An order is a count of release commits, never a commit position: a release counts the release
 * commits before it, a changelog the ones before the commit that added it - all of them while it is
 * uncommitted, and still all of them once committed after the newest release.
 */
const releaseCommitsBefore = (opts: { positions: number[]; position: number }): number => {
  return opts.positions.filter((position) => {
    return position < opts.position;
  }).length;
};

interface IPositionedRelease {
  dir: string;
  record: IReleaseRecord;
}

/**
 * The groups of the first template that reads the tag. The current template is tried first, so a tag it reads is never
 * read by a legacy one; a legacy template reads only a tag whose version starts with a digit, because `<version>` is
 * `\S+` and `v<version>` would otherwise read `vulcan-v0.4.8` as the version `ulcan-v0.4.8`.
 */
const groupsOf = (opts: {
  patterns: RegExp[];
  tag: string;
}): { version: string; dir: string | undefined; isLegacy: boolean } | undefined => {
  const indexedPatterns = opts.patterns.entries();

  for (const [index, pattern] of indexedPatterns) {
    const groups = pattern.exec(opts.tag)?.groups;
    const version = groups?.version;

    if (version === undefined || (index > 0 && !/^\d/.test(version))) {
      continue;
    }

    return { version, dir: groups?.dir, isLegacy: index > 0 };
  }

  return undefined;
};

/** Every tag the patterns read, for a declared package - ignored tags and unknown packages left out. */
const releasesOf = (opts: {
  project: IAtlasProject;
  positions: Map<string, number>;
}): IPositionedRelease[] => {
  const { project } = opts;
  const patterns = [project.tagPattern, ...(project.legacyTagPatterns ?? [])].map((template) => {
    return ReleaseTemplate.compile({ template });
  });
  const ignored = project.ignoreTags.map((glob) => {
    return new Bun.Glob(glob);
  });
  const live = project.packages
    .filter((entry) => {
      return !entry.retired;
    })
    .map((entry) => {
      return entry.dir;
    });
  const format =
    '%(refname:strip=2)%09%(objectname)%09%(*objectname)%09%(authordate:short)%09%(*authordate:short)';

  return git({ root: project.root, args: ['for-each-ref', 'refs/tags', `--format=${format}`] })
    .split('\n')
    .filter((entry) => {
      return entry.length > 0;
    })
    .flatMap((entry) => {
      const [tag, object, peeled, date, peeledDate] = entry.split('\t');
      const commit = peeled.length > 0 ? peeled : object;
      const position = opts.positions.get(commit);
      const read = groupsOf({ patterns, tag });

      // A tag outside HEAD's history (an unmerged branch) released nothing on this ref.
      if (
        ignored.some((glob) => {
          return glob.match(tag);
        }) ||
        read === undefined ||
        position === undefined
      ) {
        return [];
      }

      // A tag's directory resolves like any value - a renamed package's old tags are its history.
      const owner =
        read.dir === undefined
          ? undefined
          : PackageMap.directoryOf({ value: read.dir, packages: project.packages });
      const dirs = read.dir === undefined ? live : owner === undefined ? [] : [owner];
      const record: IReleaseRecord = {
        version: read.version,
        date: peeledDate.length > 0 ? peeledDate : date,
        sha: commit.slice(0, SHORT_SHA_LENGTH),
        order: position,
        ...(read.isLegacy ? { tag } : {}),
      };

      return dirs.map((dir) => {
        return { dir, record };
      });
    });
};

/** When each changelog file was first added on the first-parent line; a rename keeps the first add. */
const changelogPositionsOf = (opts: {
  root: string;
  directory: string;
  positions: Map<string, number>;
}): Map<string, number> => {
  const log = git({
    root: opts.root,
    args: [
      'log',
      '--first-parent',
      '--diff-filter=AR',
      '-M',
      '--name-status',
      '--format=commit %H',
      '--',
      relative(opts.root, opts.directory),
    ],
  });
  const added = new Map<string, number>();
  let current = UNCOMMITTED_POSITION;

  // `git log` is newest first; a rename must see the add before it, so walk it oldest first.
  const blocks = log
    .split(/^commit /m)
    .filter((block) => {
      return block.trim().length > 0;
    })
    .reverse();

  for (const block of blocks) {
    const [hash, ...lines] = block.trim().split('\n');

    current = opts.positions.get(hash.trim()) ?? UNCOMMITTED_POSITION;

    for (const line of lines) {
      const [status, from, to] = line.split('\t');

      if (status === 'A' && from !== undefined) {
        added.set(basename(from), added.get(basename(from)) ?? current);
      }

      if (status?.startsWith('R') && from !== undefined && to !== undefined) {
        added.set(basename(to), added.get(basename(from)) ?? current);
      }
    }
  }

  return added;
};

export class ReleaseCompute {
  /** The frontmatter `title`, falling back to the file stem - never blank. */
  static titleOfChangelog(opts: { text: string; file: string }): string {
    const { data } = CorpusFrontmatter.parse({ text: opts.text, path: opts.file });

    return typeof data.title === 'string' && data.title.length > 0
      ? data.title
      : opts.file.replace(/\.md$/, '');
  }

  /** The first `<Badge ... text="X" />` in the file, or `null` when it carries none; the short `Breaking` is reported as `Breaking Change`. */
  static badgeOfChangelog(opts: { text: string }): string | null {
    const kind = BADGE_TEXT_PATTERN.exec(opts.text)?.[1];

    return kind === undefined ? null : BreakingBadge.canonical({ text: kind });
  }

  /**
   * Project Contract v1, D1: the release table, computed from git when atlas reads a source - nothing
   * is committed, so it is never one release behind. Releases are the tags `tagPattern` reads; each
   * dated changelog entry falls after the releases before the commit that added it, or where its
   * `release: '<npm name>@<version>'` override places it. Without history (a checkout fetched without
   * git, a repository with no commit) there are no releases, and the dated entries carry no order.
   */
  static compute(opts: { project: IAtlasProject }): IReleaseTable {
    const { project } = opts;
    const live = project.packages
      .filter((entry) => {
        return !entry.retired;
      })
      .map((entry) => {
        return entry.dir;
      })
      .sort((left, right) => {
        return TextValue.compare({ left, right });
      });
    const packageMap = project.packages.map((entry) => {
      return {
        dir: entry.dir,
        name: entry.name,
        aliases: entry.aliases,
      };
    });

    if (!existsSync(project.root)) {
      return { livePackages: live, releases: {}, changelogs: [], packageMap };
    }

    const hasHistory =
      isRepositoryRoot({ root: project.root }) && hasCommits({ root: project.root });
    const positions = hasHistory ? positionsOf({ root: project.root }) : new Map<string, number>();
    const positioned = hasHistory ? releasesOf({ project, positions }) : [];
    const releasePositions = [
      ...new Set(
        positioned.map((entry) => {
          return entry.record.order ?? 0;
        }),
      ),
    ].sort((left, right) => {
      return left - right;
    });

    const countOf = (position: number): number => {
      return releaseCommitsBefore({ positions: releasePositions, position });
    };

    const releases: Record<string, IReleaseRecord[]> = {};

    const dirs = [
      ...new Set(
        positioned.map((entry) => {
          return entry.dir;
        }),
      ),
    ].sort((left, right) => {
      return TextValue.compare({ left, right });
    });

    for (const dir of dirs) {
      releases[dir] = positioned
        .filter((entry) => {
          return entry.dir === dir;
        })
        .map((entry) => {
          return { ...entry.record, order: countOf(entry.record.order ?? 0) };
        })
        .sort((left, right) => {
          return (right.order ?? 0) - (left.order ?? 0);
        });
    }

    const directory = project.knowledge.changelogs;
    const changelogs: IChangelogRecord[] = [];
    const versionFolders: string[] = [];

    // A changelog directory, or entry, that is a symlink out of the repository is not its history.
    if (
      directory !== undefined &&
      existsSync(directory) &&
      DirectoryPath.isWithin({ path: directory, directory: project.root })
    ) {
      const added = hasHistory
        ? changelogPositionsOf({ root: project.root, directory, positions })
        : undefined;
      const files = readdirSync(directory)
        .filter((file) => {
          return DATE_PREFIX_PATTERN.test(file);
        })
        .filter((file) => {
          return DirectoryPath.isWithin({ path: join(directory, file), directory: project.root });
        })
        .sort((left, right) => {
          return TextValue.compare({ left, right });
        })
        .reverse();

      for (const file of files) {
        const text = readFileSync(`${directory}/${file}`, 'utf8');
        const { data } = CorpusFrontmatter.parse({ text, path: file });
        const listed: unknown[] = Array.isArray(data.packages) ? data.packages : [];
        const override =
          typeof data.release === 'string' ? RELEASE_OVERRIDE_PATTERN.exec(data.release) : null;
        const overrideDir = project.packages.find((entry) => {
          return entry.name === override?.[1];
        })?.dir;
        const placed = releases[overrideDir ?? '']?.find((record) => {
          return record.version === override?.[2];
        });

        const record: IChangelogRecord = {
          id: `changelog:${file.replace(/\.md$/, '')}`,
          file,
          date: DATE_PREFIX_PATTERN.exec(file)?.[1] ?? '',
          title: ReleaseCompute.titleOfChangelog({ text, file }),
          packages: PackageMap.directoriesOf({
            values: listed.filter((item): item is string => {
              return typeof item === 'string';
            }),
            packages: project.packages,
          }),
          badge: ReleaseCompute.badgeOfChangelog({ text }),
          ...(added === undefined
            ? {}
            : { order: placed?.order ?? countOf(added.get(file) ?? UNCOMMITTED_POSITION) }),
        };
        const badges: unknown[] = Array.isArray(data.badges) ? data.badges : [];

        if (BreakingBadge.isIn({ text, badges })) {
          record.breaking = true;
        }

        const migration = MigrationSchema.safeParse(data.migration);

        // An invalid block is left out: `changelogs check` is where it fails, never the table.
        if (migration.success) {
          record.migration = migration.data;
        }

        changelogs.push(record);
      }

      const folders = VersionFolders.read({ directory, within: project.root }).filter((folder) => {
        return folder.hasLog;
      });
      const openOrder = hasHistory ? countOf(UNCOMMITTED_POSITION) : undefined;
      const lines = FolderRecords.linesOf({ folders, releases, openOrder });

      for (const record of changelogs) {
        const into = FolderRecords.foldedInto({ lines, order: record.order });

        if (into !== undefined) {
          record.foldedInto = into;
        }
      }

      versionFolders.push(
        ...folders.map((folder) => {
          return folder.name;
        }),
      );
      changelogs.push(...FolderRecords.build({ project, folders, releases, openOrder }));
    }

    return { livePackages: live, releases, changelogs, versionFolders, packageMap };
  }
}
