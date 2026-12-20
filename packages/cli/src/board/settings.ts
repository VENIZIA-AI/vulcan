import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentConstants } from '../agents/common/constants.ts';
import { Fallback } from '../common/fallback.ts';
import { LocalSettings } from '../common/local-settings.ts';
import { RecordValue } from '../common/record.ts';
import { ProjectTmp } from '../hooks/project-tmp.ts';
import { BoardAgentSetting } from './agent-setting.ts';
import { BoardConstants, BoardServe, ProviderTypes } from './common/index.ts';
import type { IBoardProvider } from './common/index.ts';
import { BoardLogo } from './logo.ts';
import { BoardAgentSettingSchema, BoardAgentsSchema } from './schema.ts';
import type { TBoardAgentSetting } from './schema.ts';

/** The board settings of a project, resolved from its config, manifest and profile. */
export interface IBoardSettings {
  title: string;
  owner: string;
  logo?: string;
  key: string;
  shapes: Record<string, string>;
  /** The name of the address of `vulcan board serve`: `board.hostname`, else the default. */
  hostname: string;
  /** The listed `board.agents` keys with no lane; empty when none is listed, and then every agent shows. */
  roster: string[];
  /** A helper to the listed name it works under; shown as a label on its own card. */
  lanes: Record<string, string>;
  /** What `board.agents` says each agent is. */
  roles: Record<string, string>;
  /** The code host to read: `provider`, else GitHub. */
  provider: IBoardProvider;
  /** Why a setting was not used, for the note the command prints. */
  notes: string[];
}

/** What the project calls things on the board page: its manifest block, with the fallbacks that keep VULCAN neutral. */
export class BoardSettings {
  /**
   * The names for the page. The owner is `board.owner`, else `gitUser` (`git config user.name`), else `Owner`; the
   * title is `board.title`, else the project name and "Board"; the logo is `board.logo`, an SVG in the project, as a
   * `data:` URL, and none when it is not set, is missing, is too large or is not an SVG. Nothing here is a default of
   * any one organisation.
   */
  static resolve(opts: {
    manifest: unknown;
    gitUser: string | undefined;
    readLogo: (path: string) => string | undefined;
  }): IBoardSettings {
    const manifest = RecordValue.isRecord(opts.manifest) ? opts.manifest : {};
    const block = RecordValue.isRecord(manifest.board) ? manifest.board : {};
    const name =
      typeof manifest.name === 'string' && manifest.name !== '' ? manifest.name : 'Project';

    const text = (value: unknown): string | undefined => {
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
    };

    const notes: string[] = [];
    const { shapes, roster, lanes, roles, problem } = BoardSettings.agentsOf({
      value: block.agents,
    });
    const logoPath = text(block.logo);
    const logo = logoPath === undefined ? undefined : opts.readLogo(logoPath);

    if (problem !== undefined) {
      notes.push(`board.page.agents is not used: ${problem}`);
    }

    if (logoPath !== undefined && logo === undefined) {
      notes.push(
        `board.page.logo ${logoPath} is missing, outside the project, over 100 KB or not an SVG: no logo`,
      );
    }

    const provider = RecordValue.isRecord(manifest.provider) ? manifest.provider : {};
    const host = text(provider.host);

    return {
      provider: {
        type: provider.type === ProviderTypes.GITLAB ? ProviderTypes.GITLAB : ProviderTypes.GITHUB,
        host:
          host !== undefined && BoardConstants.GITLAB_HOST.test(host)
            ? host
            : BoardConstants.GITLAB_DEFAULT_HOST,
      },
      title: text(block.title) ?? `${name} Board`,
      hostname:
        typeof block.hostname === 'string' && BoardServe.HOSTNAME.test(block.hostname)
          ? block.hostname
          : BoardServe.DEFAULT_HOSTNAME,
      owner: text(block.owner) ?? text(opts.gitUser) ?? BoardConstants.DEFAULT_OWNER,
      ...(logo === undefined ? {} : { logo }),
      key:
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'project',
      shapes,
      roster,
      lanes,
      roles,
      notes,
    };
  }

  /** The faces, the roster, the lanes and the roles of `board.agents`. A value that is no face or object is skipped; a lane that cannot be honoured drops the whole block, with `problem` saying why. */
  private static agentsOf(opts: { value: unknown }): Pick<
    IBoardSettings,
    'shapes' | 'roster' | 'lanes' | 'roles'
  > & {
    problem?: string;
  } {
    const listed: Record<string, TBoardAgentSetting> = {};

    const valueEntries = Object.entries(RecordValue.isRecord(opts.value) ? opts.value : {});

    for (const [name, value] of valueEntries) {
      const entry = BoardAgentSettingSchema.safeParse(value);

      if (entry.success) {
        listed[name] = entry.data;
      }
    }

    const parsed = BoardAgentsSchema.safeParse(listed);

    if (!parsed.success) {
      return {
        shapes: {},
        roster: [],
        lanes: {},
        roles: {},
        problem: parsed.error.issues[0]?.message ?? 'not valid',
      };
    }

    const shapes: Record<string, string> = {};
    const lanes: Record<string, string> = {};
    const roles: Record<string, string> = {};
    const roster: string[] = [];

    const dataEntries = Object.entries(parsed.data);

    for (const [name, setting] of dataEntries) {
      const shape = BoardAgentSetting.shapeOf({ setting });
      const lane = BoardAgentSetting.laneOf({ setting });
      const role = BoardAgentSetting.roleOf({ setting });

      if (shape !== undefined) {
        shapes[name] = shape;
      }

      if (role !== undefined) {
        roles[name] = role;
      }

      if (lane === undefined) {
        roster.push(name);
      } else {
        lanes[name] = lane;
      }
    }

    return { shapes, roster, lanes, roles };
  }

  /** The project's folder for temporary files (`ProjectTmp.projectOf`): where `--open` writes its page. */
  static tmpOf(opts: { root: string }): string {
    return ProjectTmp.projectOf(opts);
  }

  /** `git config user.name` of the project, or `undefined`. */
  static gitUserOf(opts: { root: string }): string | undefined {
    const git = spawnSync('git', ['config', 'user.name'], {
      cwd: opts.root,
      encoding: 'utf8',
      timeout: 5000,
    });

    return git.status === 0 ? git.stdout.trim() : undefined;
  }

  /** `resolve` for the project at `root`: its manifest, the git user (read by `readGitUser`, by default from git), and the logo file. */
  static read(opts: { root: string; readGitUser?: () => string | undefined }): IBoardSettings {
    const manifest = Fallback.of({
      read: (): unknown => {
        return JSON.parse(readFileSync(join(opts.root, BoardConstants.MANIFEST_FILE), 'utf8'));
      },
      orElse: {},
    });

    const own = LocalSettings.read({ root: opts.root }).boardAgents;
    const checked = own === undefined ? undefined : BoardAgentsSchema.safeParse(own);
    const block =
      RecordValue.isRecord(manifest) && RecordValue.isRecord(manifest.board) ? manifest.board : {};
    const settings = BoardSettings.resolve({
      // This checkout's roster replaces the committed one only when it is valid; the manifest is never written with it.
      manifest: checked?.success
        ? {
            ...(RecordValue.isRecord(manifest) ? manifest : {}),
            board: { ...block, agents: checked.data },
          }
        : manifest,
      gitUser: (
        opts.readGitUser ??
        (() => {
          return BoardSettings.gitUserOf({ root: opts.root });
        })
      )(),
      readLogo: (path) => {
        return BoardLogo.read({ root: opts.root, path });
      },
    });
    const issue = checked === undefined || checked.success ? undefined : checked.error.issues[0];

    return issue === undefined
      ? settings
      : {
          ...settings,
          notes: [
            ...settings.notes,
            `board.page.agents in ${AgentConstants.LOCAL_FILE} is not used: ${[issue.path.join('.'), issue.message].filter(Boolean).join(': ')}`,
          ],
        };
  }
}
