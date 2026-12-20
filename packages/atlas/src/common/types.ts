import type {
  AppSides,
  Corpora,
  LibraryTypes,
  PackageTypes,
  SkillSources,
  SourcePins,
} from './constants.ts';

/** The values of a const class's static fields: `TConstValue<typeof Colors>` is `'red' | 'blue'`. */
export type TConstValue<TClass> = Extract<TClass[keyof TClass], string | number> & {};

/** The base of a const class that validates values, shared with okf. */
export { ConstClass } from '@venizia/vulcan-okf';

export type TCorpus = TConstValue<typeof Corpora>;

export type TSkillSource = TConstValue<typeof SkillSources>;

export type TPackageType = TConstValue<typeof PackageTypes>;

export type TLibraryType = TConstValue<typeof LibraryTypes>;

export type TAppSide = TConstValue<typeof AppSides>;

export type TSourcePin = TConstValue<typeof SourcePins>;

export type { ILogger, TLogLevel } from '@venizia/vulcan-okf';

/** The part of a package.json the generators read. */
export interface IPackageManifest {
  name: string;
  /** Conditions other than `types` (`import`, `require`, `default`...) are read by nobody here. */
  exports: Record<string, string | { types?: string; [condition: string]: unknown }>;
}

/** One `exports` subpath and the declaration file that types it. */
export interface IDeclarationEntry {
  subpath: string;
  types: string;
}

/** One package of a run: its manifest and the absolute declaration file of each typed entry. */
export interface IPackageEntries {
  name: string;
  manifest: IPackageManifest;
  entries: { subpath: string; file: string }[];
}
