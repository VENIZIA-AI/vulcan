import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { VulcanError } from '../common/error.ts';
import { RecordValue } from '../common/record.ts';
import { TextValue } from '../common/text.ts';
import { OkfProjectConstants } from './common/index.ts';
import type {
  IOkfPackage,
  IOkfProject,
  IOkfRegionEntry,
  IOkfRendererEntry,
} from './common/index.ts';

type TRecord = Record<string, unknown>;

const recordOf = (opts: { value: unknown }): TRecord => {
  return RecordValue.isRecord(opts) ? opts.value : {};
};

const arrayOf = (opts: { value: unknown }): unknown[] => {
  return Array.isArray(opts.value) ? opts.value : [];
};

const stringsOf = (opts: { value: unknown }): string[] => {
  return arrayOf(opts).filter((item): item is string => {
    return typeof item === 'string';
  });
};

/** `@acme/shop-workspace` -> `SHOP`; the directory name when the project has no package.json name. */
const brandOf = (opts: { root: string }): string => {
  const manifest = join(opts.root, 'package.json');
  const parsed = { value: existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {} };
  const name = TextValue.stringOr({
    value: recordOf(parsed).name,
    fallback: opts.root.split('/').pop() ?? '',
  });

  return name
    .replace(/^@[^/]+\//, '')
    .replace(/-workspace$/, '')
    .toUpperCase();
};

const packagesOf = (opts: { value: unknown; root: string }): IOkfPackage[] => {
  return arrayOf(opts).flatMap((item) => {
    const entry = recordOf({ value: item });
    const dir = entry.dir;

    return typeof dir === 'string'
      ? [
          {
            dir,
            name: TextValue.stringOr({ value: entry.name, fallback: dir }),
            path: resolve(
              opts.root,
              TextValue.stringOr({ value: entry.path, fallback: `packages/${dir}` }),
            ),
            retired: entry.retired === true,
          },
        ]
      : [];
  });
};

const renderersOf = (opts: { value: unknown }): IOkfRendererEntry[] => {
  return arrayOf(opts).flatMap((item) => {
    if (typeof item === 'string') {
      return [{ id: item, options: {} }];
    }

    const entry = recordOf({ value: item });
    const id = entry.id;

    if (typeof id !== 'string') {
      return [];
    }

    const module = typeof entry.module === 'string' ? entry.module : undefined;

    return [
      {
        id,
        ...(module === undefined ? {} : { module }),
        options: recordOf({ value: entry.options }),
      },
    ];
  });
};

const regionsOf = (opts: { value: unknown; bundle: string }): IOkfRegionEntry[] => {
  return arrayOf(opts).flatMap((item) => {
    const entry = recordOf({ value: item });
    const { id, file, renderer } = entry;

    return typeof id === 'string' && typeof file === 'string' && typeof renderer === 'string'
      ? [{ id, file: resolve(opts.bundle, file), renderer }]
      : [];
  });
};

const coverageOf = (opts: {
  value: unknown;
}): { name: string; path: string; exclude: string[]; denylist: string[] }[] => {
  return arrayOf(opts).flatMap((item) => {
    const entry = recordOf({ value: item });

    return typeof entry.name === 'string' && typeof entry.path === 'string'
      ? [
          {
            name: entry.name,
            path: entry.path,
            exclude: stringsOf({ value: entry.exclude }),
            denylist: stringsOf({ value: entry.denylist }),
          },
        ]
      : [];
  });
};

const GLOB_CHARACTERS = /[*?[\]{}]/;

/** `okf.contents.files`: literal paths and globs from the root, as absolute paths, each file once, in the order given. */
const contentsFilesOf = (opts: { patterns: string[]; root: string }): string[] => {
  return [
    ...new Set(
      opts.patterns.flatMap((pattern) => {
        return GLOB_CHARACTERS.test(pattern)
          ? [...new Bun.Glob(pattern).scanSync({ cwd: opts.root, onlyFiles: true })]
              .sort()
              .map((file) => {
                return resolve(opts.root, file);
              })
          : [resolve(opts.root, pattern)];
      }),
    ),
  ];
};

/** The handoff, parsed: only `vulcan atlas` or `vulcan okf` writes it, so anything else is okf run by hand. */
const parsedOf = (opts: { text: string }): unknown => {
  try {
    return JSON.parse(opts.text);
  } catch (error) {
    throw VulcanError.of({
      message:
        'okf: VULCAN_CONFIG is not valid JSON - run okf through `vulcan atlas` or `vulcan okf`',
      cause: error,
    });
  }
};

/** The last handoff read and what it gave: okf reads its project once per process. */
let cached: { text: string; root: string; project: IOkfProject } | undefined;

export class OkfProject {
  /**
   * okf's view of the project, from what `vulcan atlas` or `vulcan okf` hands it. The cli validated the config already;
   * this only reads it, with the schema's defaults for anything absent, and resolves every path.
   */
  static read(): IOkfProject {
    const text = process.env[OkfProjectConstants.CONFIG_ENV];
    const root = process.env[OkfProjectConstants.ROOT_ENV];

    if (text === undefined || root === undefined) {
      throw VulcanError.of({ message: 'okf: no project config - run through `vulcan okf`' });
    }

    if (cached?.text === text && cached.root === root) {
      return cached.project;
    }

    const config = recordOf({ value: parsedOf({ text }) });
    const knowledge = recordOf({ value: config.knowledge });
    const okf = recordOf({ value: config.okf });
    const bundle = resolve(
      root,
      TextValue.stringOr({ value: knowledge.bundle, fallback: OkfProjectConstants.DEFAULT_BUNDLE }),
    );
    const changelogs = knowledge.changelogs;
    const wiki = knowledge.wiki;
    const atlas = recordOf({ value: config.atlas });

    const project: IOkfProject = {
      root,
      bundle,
      ...(typeof changelogs === 'string' ? { changelogs: resolve(root, changelogs) } : {}),
      tagPattern: TextValue.stringOr({
        value: atlas.tagPattern,
        fallback: OkfProjectConstants.DEFAULT_TAG_PATTERN,
      }),
      legacyTagPatterns: stringsOf({ value: atlas.legacyTagPatterns }),
      contentsFiles: contentsFilesOf({
        patterns: Array.isArray(recordOf({ value: okf.contents }).files)
          ? stringsOf({ value: recordOf({ value: okf.contents }).files })
          : OkfProjectConstants.DEFAULT_CONTENTS_FILES,
        root,
      }),
      packages: packagesOf({ value: config.packages, root }),
      renderers: renderersOf({ value: okf.renderers }),
      regions: regionsOf({ value: okf.regions, bundle }),
      coverage: coverageOf({ value: okf.coverage }),
      denylist: new Set(stringsOf({ value: okf.denylist })),
      brand: TextValue.stringOr({ value: okf.brand, fallback: brandOf({ root }) }),
    };

    if (typeof wiki === 'string') {
      project.wiki = resolve(root, wiki);
    }

    cached = { text, root, project };

    return project;
  }
}
