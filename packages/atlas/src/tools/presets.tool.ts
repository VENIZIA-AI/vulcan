import { LibraryTypes, PackageTypes } from '#src/common/constants';
import type { IAtlasPreset, IAtlasProject } from '#src/common/project-config';
import type { TLibraryType } from '#src/common/types';
import type { IToolHandler } from '#src/protocol/common/index';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  OFFICIAL_PRESETS,
  OfficialPresets,
  PresetsInputSchema,
  ToolInput,
  ToolTriggers,
} from './common/index.ts';
import type { IOfficialPreset } from './common/index.ts';

const DESCRIPTION =
  'Lists the presets this project can create from, the folder each one lands in and the exact ' +
  '`vulcan package add` command for the `type` you ask (app by default, lib for a library other apps import, shared ' +
  'for a side-neutral package other apps import): the ' +
  'presets this project recorded first, then the official ones it has not used yet, marked ' +
  '`inProject: false`. When no preset fits the type it says so plainly: then ask the user, never ' +
  'hand-write the package.';

const INPUT_JSON_SCHEMA = z.toJSONSchema(PresetsInputSchema);

const ADD = 'bun node_modules/.bin/vulcan package add';

const NO_HAND_WRITING = 'do not hand-write package.json, tsconfig or scripts';

interface IPresetEntry {
  preset: string;
  side?: string;
  summary: string;
  /** The one folder it lands in; null when the layout names none or several (then `folders` lists them). */
  folder: string | null;
  /** Every folder the layout lists for this type, when there is more than one: name one with the folder flag. */
  folders?: string[];
  command: string;
  /** `true` for a preset this project recorded; `false` for an official one it has not used yet. */
  inProject: boolean;
}

/** A layout value as a list: one folder, several, or none. */
const listOf = (opts: { value: string | string[] | undefined }): string[] => {
  return opts.value === undefined ? [] : typeof opts.value === 'string' ? [opts.value] : opts.value;
};

/** The folders an app of this side can land in: the layout's, or none (never invented). */
const appFoldersOf = (opts: {
  project: IAtlasProject | undefined;
  side: IAtlasPreset['side'];
}): string[] => {
  return listOf({ value: opts.project?.layout?.[opts.side] });
};

/** The folders a library can land in: the layout's shared folders, else the one folder the existing libraries share. */
const libFoldersOf = (opts: { project: IAtlasProject | undefined }): string[] => {
  const shared = listOf({ value: opts.project?.layout?.shared });

  if (shared.length > 0) {
    return shared;
  }

  const folders = [
    ...new Set(
      (opts.project?.packages ?? [])
        .filter((entry) => {
          return entry.type === PackageTypes.LIB && !entry.retired;
        })
        .map((entry) => {
          return dirname(entry.path);
        }),
    ),
  ];

  return folders.length === 1 ? folders : [];
};

/** The folder flag of a command: nothing when the layout names the one folder, a placeholder (with the list) otherwise. */
const folderFlagOf = (opts: { flag: string; folders: string[] }): string => {
  return opts.folders.length === 1
    ? ''
    : ` ${opts.flag} <${opts.folders.length === 0 ? 'folder' : opts.folders.join('|')}>`;
};

const appEntry = (opts: {
  project: IAtlasProject | undefined;
  spec: string;
  side: IAtlasPreset['side'];
  summary: string;
  name: string;
  inProject: boolean;
}): IPresetEntry => {
  const folders = appFoldersOf({ project: opts.project, side: opts.side });
  const dirFlag = folderFlagOf({ flag: `--${opts.side}-dir`, folders });
  const api = opts.side === 'frontend' ? ' --api <backend app> | --no-api' : '';

  return {
    preset: opts.spec,
    side: opts.side,
    summary: opts.summary,
    folder: folders.length === 1 ? (folders[0] ?? null) : null,
    ...(folders.length > 1 ? { folders } : {}),
    command: `${ADD} --preset ${opts.spec} --app ${opts.name}${dirFlag}${api}`,
    inProject: opts.inProject,
  };
};

const libEntry = (opts: {
  project: IAtlasProject | undefined;
  spec: string;
  summary: string;
  name: string;
  inProject: boolean;
  /** The flag of the command is the type's name. */
  type: TLibraryType;
}): IPresetEntry => {
  const folders = libFoldersOf({ project: opts.project });

  return {
    preset: opts.spec,
    summary: opts.summary,
    folder: folders.length === 1 ? (folders[0] ?? null) : null,
    ...(folders.length > 1 ? { folders } : {}),
    command: `${ADD} --preset ${opts.spec} --${opts.type} ${opts.name}${folderFlagOf({ flag: '--dir', folders })}`,
    inProject: opts.inProject,
  };
};

/**
 * The entries of one library type: the recorded presets that ship it, then the official ones that ship it
 * and that the project has not recorded for it.
 */
const libraryEntries = (opts: {
  type: TLibraryType;
  project: IAtlasProject | undefined;
  recorded: IAtlasPreset[];
  official: IOfficialPreset[];
  name: string;
}): IPresetEntry[] => {
  const { type, project, recorded, name } = opts;

  return [
    ...recorded.flatMap((preset) => {
      const summary = preset[type];

      return summary === undefined
        ? []
        : [libEntry({ project, spec: preset.spec, summary, name, inProject: true, type })];
    }),
    ...opts.official.flatMap((official) => {
      const summary = official[type];
      const isRecorded = recorded.some((preset) => {
        return (
          OfficialPresets.idOf({ spec: preset.spec }) === official.id && preset[type] !== undefined
        );
      });

      return summary === undefined || isRecorded
        ? []
        : [libEntry({ project, spec: official.id, summary, name, inProject: false, type })];
    }),
  ];
};

/** The entries for apps: the recorded presets of the side asked, then the official ones of it the project has not used. */
const appEntries = (opts: {
  project: IAtlasProject | undefined;
  recorded: IAtlasPreset[];
  official: IOfficialPreset[];
  side: IAtlasPreset['side'] | undefined;
  name: string;
}): IPresetEntry[] => {
  const { project, recorded, name } = opts;

  const fits = (side: IAtlasPreset['side']): boolean => {
    return opts.side === undefined || side === opts.side;
  };

  return [
    ...recorded
      .filter((preset) => {
        return fits(preset.side);
      })
      .map((preset) => {
        return appEntry({
          project,
          spec: preset.spec,
          side: preset.side,
          summary: preset.summary,
          name,
          inProject: true,
        });
      }),
    ...opts.official
      .filter((official) => {
        return (
          fits(official.side) &&
          !recorded.some((preset) => {
            return OfficialPresets.idOf({ spec: preset.spec }) === official.id;
          })
        );
      })
      .map((official) => {
        return appEntry({
          project,
          spec: official.id,
          side: official.side,
          summary: official.summary,
          name,
          inProject: false,
        });
      }),
  ];
};

const LIBRARY_TYPES: TLibraryType[] = [LibraryTypes.LIB, LibraryTypes.SHARED];

export class PresetsTool {
  /**
   * The presets of this project for the type asked, from the manifest `vulcan project sync` renders: nothing is
   * read from `node_modules`. The recorded presets come first; the official ones the project has not
   * used follow, marked `inProject: false`, so an agent never concludes that no frontend preset exists
   * because the project has none yet. A type no preset makes is said plainly, never filled with an app
   * preset or an invented command.
   */
  static build(opts: {
    project: IAtlasProject | undefined;
    projects?: string;
    /** The official presets offered after the recorded ones; the published list by default. */
    official?: IOfficialPreset[];
  }): IToolHandler {
    return {
      definition: {
        name: 'presets',
        description: `${ToolTriggers.presets({ projects: opts.projects ?? opts.project?.name })} ${DESCRIPTION}`,
        inputSchema: INPUT_JSON_SCHEMA,
      },
      call: async ({ args }) => {
        const input = ToolInput.parse({ schema: PresetsInputSchema, args });
        const type = input.type ?? PackageTypes.APP;
        const name = input.name ?? '<name>';
        const { project, official = OFFICIAL_PRESETS } = opts;
        const libraryType = LIBRARY_TYPES.find((candidate) => {
          return candidate === type;
        });

        if (type !== PackageTypes.APP && libraryType === undefined) {
          return {
            type,
            presets: [],
            note: `no preset makes a ${type} (vulcan package add makes apps, libs and shared packages): ask the user how it should be made; ${NO_HAND_WRITING}, and do not use an app, lib or shared preset for it`,
          };
        }

        const recorded = project?.presets ?? [];
        const entries: IPresetEntry[] =
          libraryType === undefined
            ? appEntries({ project, recorded, official, side: input.side, name })
            : libraryEntries({ type: libraryType, project, recorded, official, name });

        if (entries.length === 0) {
          return {
            type,
            presets: [],
            note: `no preset makes a ${type}: ask the user how it should be made; ${NO_HAND_WRITING}, and do not use an app preset for it`,
          };
        }

        if (
          entries.some((entry) => {
            return entry.inProject;
          })
        ) {
          return { type, presets: entries };
        }

        return {
          type,
          presets: entries,
          note:
            recorded.length === 0
              ? 'this project recorded no preset: the entries are the official ones, marked inProject false; ask the user which to use'
              : `no recorded preset makes a ${type === PackageTypes.APP ? (input.side ?? PackageTypes.APP) : type}: the entries are the official ones, marked inProject false; ask the user which to use, and ${NO_HAND_WRITING}`,
        };
      },
    };
  }
}
