/**
 * The API reference of a project's packages: one markdown page for each `exports` entry, listing every
 * export with its kind, its TSDoc and its declaration, read from the same symbol records the `symbol`
 * tool serves. A long entry is split into numbered parts. The pages go under the wiki, are generated and are
 * never edited; `check` fails when one is stale. Usage: vulcan atlas api gen|check
 */

import { DeclarationText } from '#src/symbols/declaration-text';
import type { ISymbolRecord } from '#src/symbols/index';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** A further page of a long entry. */
export interface IAPIPart {
  file: string;
  text: string;
}

/** The page of an entry: the file it is written to and the text, and the parts a long one is split into. */
export interface IAPIPage {
  parts: IAPIPart[];
  file: string;
  specifier: string;
  text: string;
  total: number;
  undocumented: string[];
}

/** A package of the project: its npm name and its folder, as the manifest has them. */
export interface IAPIPackage {
  name: string;
  path: string;
}

/** An export an entry lists but another entry declares. */
interface IReexport {
  name: string;
  home: string;
}

export class APIReference {
  /** Under the wiki content directory. */
  static readonly DIRECTORY = 'references/api';
  static readonly INDEX_FILE = 'index.md';
  /**
   * The longest a page is before its declarations move to parts. A built page was measured at up to eleven times its
   * markdown, so this keeps its chunk under the bundler's default warning of 500 kB.
   */
  static readonly MAX_PAGE_CHARS = 45_000;
  /** What of that a part keeps for its frontmatter, title and the way back. */
  private static readonly PART_HEAD_CHARS = 1_000;
  /** Between the file of an entry and the number of a part; two dashes, which an entry's own file name is not expected to hold. */
  private static readonly PART_SEPARATOR = '--part-';
  private static readonly GENERATED_NOTE =
    'Generated from the built declarations by `vulcan atlas api gen` - do not edit.';

  /** A file this command wrote carries its note; a page someone wrote by hand in the same folder does not. */
  static isGenerated(opts: { text: string }): boolean {
    return opts.text.includes(APIReference.GENERATED_NOTE);
  }

  /**
   * The exports that have a declaration to document and no TSDoc on it, for each entry that has any. A re-export of a
   * third-party declaration or of a whole module has none of its own, and an `@internal` export is not public.
   */
  static undocumentedOf(opts: {
    records: ISymbolRecord[];
    packages?: IAPIPackage[];
  }): { specifier: string; names: string[] }[] {
    return APIReference.pagesOf(opts)
      .filter((page) => {
        return page.undocumented.length > 0;
      })
      .map((page) => {
        return { specifier: page.specifier, names: page.undocumented };
      });
  }

  /** An export whose TSDoc says `@internal` is not public API: it has no page section and is not counted. */
  static isInternal(opts: { record: ISymbolRecord }): boolean {
    return /(^|\s)@internal\b/.test(opts.record.doc ?? '');
  }

  /**
   * The entry that declares each export, for the entries that list the same one. Records of one source file, line
   * and name are one export; its home is the entry of the package that owns the file (the most specific entry
   * of it: the longest specifier), or, when no package of the project owns it, the longest specifier of all.
   */
  static homesOf(opts: {
    records: ISymbolRecord[];
    packages?: IAPIPackage[];
  }): Map<ISymbolRecord, string> {
    const groups = new Map<string, ISymbolRecord[]>();

    for (const record of opts.records) {
      const key = [record.file, record.line, record.name].join('\u0000');
      const group = groups.get(key) ?? [];

      group.push(record);
      groups.set(key, group);
    }

    const homes = new Map<ISymbolRecord, string>();

    const recordGroups = groups.values();

    for (const group of recordGroups) {
      const own = group.filter((record) => {
        return !record.external;
      });
      const candidates = own.length > 0 ? own : group;
      const owner = (opts.packages ?? []).find((item) => {
        return candidates[0].file.startsWith(`${item.path}/`);
      });
      const owned = candidates.filter((record) => {
        return record.package === owner?.name;
      });
      const pool = owned.length > 0 ? owned : candidates;
      const [home] = [...pool].sort((left, right) => {
        return (
          right.specifier.length - left.specifier.length ||
          (left.specifier < right.specifier ? -1 : 1)
        );
      });

      for (const record of group) {
        homes.set(record, home.specifier);
      }
    }

    return homes;
  }

  /**
   * A page for each entry (package and subpath) the records name, sorted by specifier. An export is listed once, on
   * its home entry; an entry that only re-exports it names the home.
   */
  static pagesOf(opts: { records: ISymbolRecord[]; packages?: IAPIPackage[] }): IAPIPage[] {
    const records = opts.records.filter((item) => {
      return !APIReference.isInternal({ record: item });
    });
    const homes = APIReference.homesOf({ records, packages: opts.packages });
    const own = new Map<string, ISymbolRecord[]>();
    const reexported = new Map<string, IReexport[]>();

    for (const record of records) {
      const home = homes.get(record) ?? record.specifier;
      const entry = own.get(record.specifier) ?? [];
      const links = reexported.get(record.specifier) ?? [];

      if (home === record.specifier) {
        entry.push(record);
      } else {
        links.push({ name: record.name, home });
      }

      own.set(record.specifier, entry);
      reexported.set(record.specifier, links);
    }

    return [...own.entries()]
      .sort(([left], [right]) => {
        return left < right ? -1 : 1;
      })
      .map(([specifier, entryRecords]) => {
        return APIReference.pageOf({
          specifier,
          records: entryRecords,
          reexports: reexported.get(specifier) ?? [],
        });
      });
  }

  /** The page file of an entry: `@scope/name/testing` is `scope-name-testing.md`. */
  static fileOf(opts: { specifier: string }): string {
    return `${opts.specifier.replace(/^@/, '').replaceAll('/', '-')}.md`;
  }

  static indexOf(opts: { pages: IAPIPage[] }): string {
    const rows = opts.pages.map((page) => {
      const documented = page.total - page.undocumented.length;

      return `| [\`${page.specifier}\`](/${APIReference.DIRECTORY}/${page.file.replace(/\.md$/, '')}) | ${page.total} | ${documented} |`;
    });

    return [
      '---',
      'title: API reference',
      'description: Every export of every package entry, from the built declarations (generated).',
      '---',
      '',
      '# API reference',
      '',
      `> ${APIReference.GENERATED_NOTE}`,
      '',
      '| Entry | Exports | With TSDoc |',
      '|---|---|---|',
      ...rows,
      '',
    ].join('\n');
  }

  /** What `gen` writes: the entry pages and the index, by file name. */
  static filesOf(opts: {
    records: ISymbolRecord[];
    packages?: IAPIPackage[];
  }): Map<string, string> {
    const pages = APIReference.pagesOf(opts);

    return new Map<string, string>([
      ...pages.flatMap((page): [string, string][] => {
        return [page, ...page.parts].map((file) => {
          return [file.file, file.text];
        });
      }),
      [APIReference.INDEX_FILE, APIReference.indexOf({ pages })],
    ]);
  }

  /** The files of `directory` that differ from `expected`: missing, changed or no longer generated. Empty when fresh. */
  static staleOf(opts: { expected: Map<string, string>; directory: string }): string[] {
    const present = existsSync(opts.directory)
      ? readdirSync(opts.directory).filter((name) => {
          return name.endsWith('.md');
        })
      : [];
    const stale = [...opts.expected.entries()]
      .filter(([file, text]) => {
        const path = join(opts.directory, file);

        return !existsSync(path) || readFileSync(path, 'utf8') !== text;
      })
      .map(([file]) => {
        return file;
      });

    // A file that is not in the generated set and was not generated is someone's own page: never stale, never removed.
    const removed = present.filter((name) => {
      return (
        !opts.expected.has(name) &&
        APIReference.isGenerated({ text: readFileSync(join(opts.directory, name), 'utf8') })
      );
    });

    return [...stale, ...removed].sort();
  }

  /** Prose from a TSDoc comment made safe for the wiki: markup it did not mean is escaped outside code. */
  static proseOf(opts: { text: string }): string {
    let isFenced = false;

    return opts.text
      .split('\n')
      .map((line) => {
        if (/^\s*(```|~~~)/.test(line)) {
          isFenced = !isFenced;

          return line;
        }

        if (isFenced) {
          return line;
        }

        // Odd parts of a split on backtick runs are code spans, left as they are.
        return APIReference.labelOf({ line })
          .split(/(`+[^`]*`+)/)
          .map((part, at) => {
            return at % 2 === 1
              ? part
              : part.replaceAll('<', '&lt;').replaceAll('{{', '&#123;&#123;');
          })
          .join('');
      })
      .join('\n');
  }

  /** The tags an export's prose carries, as labels a reader understands: `@example`, `@default`, `@deprecated`. */
  private static labelOf(opts: { line: string }): string {
    const matched = /^\s*@(example|default|deprecated)\b:?\s*(.*)$/.exec(opts.line);

    if (matched === null) {
      return opts.line;
    }

    const label = `${matched[1][0].toUpperCase()}${matched[1].slice(1)}`;

    return matched[1] === 'example' && matched[2] === ''
      ? `**${label}**`
      : `**${label}:** ${matched[2]}`.trimEnd();
  }

  /** A fence longer than any run of backticks inside the text, so an example in a comment cannot close it. */
  static fenceOf(opts: { text: string }): string {
    const longest = Math.max(
      0,
      ...(opts.text.match(/`+/g) ?? []).map((run) => {
        return run.length;
      }),
    );

    return '`'.repeat(Math.max(3, longest + 1));
  }

  /**
   * The page of one entry. When it would pass `MAX_PAGE_CHARS`, the declarations go to numbered parts and the page keeps
   * a heading for every export, so a link to an export still lands on it, with the way to its declaration.
   */
  private static pageOf(opts: {
    specifier: string;
    records: ISymbolRecord[];
    reexports: IReexport[];
  }): IAPIPage {
    const records = [...opts.records].sort((left, right) => {
      return left.name.localeCompare(right.name, 'en');
    });
    const undocumented = records
      .filter((record) => {
        return (
          record.declaration !== undefined &&
          record.isModuleNamespace !== true &&
          (record.doc ?? '') === ''
        );
      })
      .map((record) => {
        return record.name;
      });
    const sections = records.map((record) => {
      return {
        record,
        lines: APIReference.sectionOf({ record }),
      };
    });
    const gap =
      undocumented.length === 0
        ? []
        : [
            `Without TSDoc (${undocumented.length}): ${undocumented
              .map((name) => {
                return `\`${name}\``;
              })
              .join(', ')}.`,
            '',
          ];
    const file = APIReference.fileOf({ specifier: opts.specifier });
    const head = [
      ...APIReference.headOf({ title: opts.specifier, specifier: opts.specifier }),
      `${records.length} exports, ${records.length - undocumented.length} with TSDoc.${opts.reexports.length === 0 ? '' : ` ${opts.reexports.length} more are re-exported from other entries (listed at the end).`}`,
      '',
      ...gap,
    ];
    const tail = APIReference.reexportsOf({ reexports: opts.reexports });
    const whole = [
      ...head,
      ...sections.flatMap((section) => {
        return section.lines;
      }),
      ...tail,
    ].join('\n');
    const page = { file, specifier: opts.specifier, total: records.length, undocumented };

    if (whole.length <= APIReference.MAX_PAGE_CHARS) {
      return { ...page, text: whole, parts: [] };
    }

    const stem = file.replace(/\.md$/, '');
    const groups = APIReference.groupsOf({ sections });
    const parts = groups.map((group, at): IAPIPart => {
      const title = `${opts.specifier} (${at + 1} of ${groups.length})`;

      return {
        file: `${stem}${APIReference.PART_SEPARATOR}${at + 1}.md`,
        text: [
          ...APIReference.headOf({ title, specifier: opts.specifier }),
          `Part ${at + 1} of ${groups.length} of [\`${opts.specifier}\`](/${APIReference.DIRECTORY}/${stem}).`,
          '',
          ...group.flatMap((section) => {
            return section.lines;
          }),
        ].join('\n'),
      };
    });
    const listed = groups.flatMap((group, at) => {
      const anchors = APIReference.anchorsOf({
        names: group.map(({ record }) => {
          return record.name;
        }),
      });
      const part = `/${APIReference.DIRECTORY}/${stem}${APIReference.PART_SEPARATOR}${at + 1}`;

      return group.flatMap(({ record }, index) => {
        return [
          `## \`${record.name}\``,
          '',
          `*${record.category}* - [Declaration](${part}${anchors[index]})`,
          '',
        ];
      });
    });

    return {
      ...page,
      text: [
        ...head,
        `The declarations are on ${groups.length} pages; each export below links to its own.`,
        '',
        ...listed,
        ...tail,
      ].join('\n'),
      parts,
    };
  }

  /** The anchor of each heading of a part, in order, as the site spells them: `-1`, `-2` past one already taken. */
  private static anchorsOf(opts: { names: string[] }): string[] {
    const taken = new Set<string>();

    return opts.names.map((name) => {
      const slug = APIReference.slugOf({ name });

      if (slug === '') {
        return '';
      }

      let anchor = slug;

      for (let at = 1; taken.has(anchor); at++) {
        anchor = `${slug}-${at}`;
      }

      taken.add(anchor);

      return `#${anchor}`;
    });
  }

  /** The anchor VitePress makes of a heading that is one name (its `slugify`). */
  private static slugOf(opts: { name: string }): string {
    return opts.name
      .normalize('NFKD')
      .replace(/[\u{300}-\u{36F}]/gu, '')
      .replace(/[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/^(\d)/, '_$1')
      .toLowerCase();
  }

  /** The frontmatter, the title and the note every page of an entry starts with. */
  private static headOf(opts: { title: string; specifier: string }): string[] {
    return [
      '---',
      `title: ${JSON.stringify(opts.title)}`,
      `description: ${JSON.stringify(`Every export of ${opts.specifier}, from the built declarations (generated).`)}`,
      '---',
      '',
      `# \`${opts.title}\``,
      '',
      `> ${APIReference.GENERATED_NOTE}`,
      '',
    ];
  }

  /** The sections in order, cut into runs that fit a page; a section longer than a page is a run of its own. */
  private static groupsOf<Section extends { lines: string[] }>(opts: {
    sections: Section[];
  }): Section[][] {
    const budget = APIReference.MAX_PAGE_CHARS - APIReference.PART_HEAD_CHARS;
    const groups: Section[][] = [];
    let size = 0;

    for (const section of opts.sections) {
      const length = section.lines.join('\n').length + 1;
      const last = groups.at(-1);

      if (last === undefined || size + length > budget) {
        groups.push([section]);
        size = length;
      } else {
        last.push(section);
        size += length;
      }
    }

    return groups;
  }

  /** One line for each export this entry only re-exports, linked to the page that declares it. */
  private static reexportsOf(opts: { reexports: IReexport[] }): string[] {
    if (opts.reexports.length === 0) {
      return [];
    }

    const lines = [...opts.reexports]
      .sort((left, right) => {
        return left.name.localeCompare(right.name, 'en');
      })
      .map((item) => {
        const page = APIReference.fileOf({ specifier: item.home }).replace(/\.md$/, '');

        return `- \`${item.name}\` from [\`${item.home}\`](/${APIReference.DIRECTORY}/${page})`;
      });

    return ['## Re-exported', '', ...lines, ''];
  }

  private static sectionOf(opts: { record: ISymbolRecord }): string[] {
    const { record } = opts;
    const code =
      record.declaration === undefined
        ? record.signature
        : DeclarationText.withoutDoc({ declaration: record.declaration });
    const fence = APIReference.fenceOf({ text: code });
    // No line number: a line moves with any edit above it, and the freshness check would fail for nothing.
    const source = record.external ? [] : [`Source: \`${record.file}\``, ''];

    return [
      `## \`${record.name}\``,
      '',
      `*${record.category}*`,
      '',
      ...((record.doc ?? '') === '' ? [] : [APIReference.proseOf({ text: record.doc ?? '' }), '']),
      `${fence}ts`,
      code,
      fence,
      '',
      ...source,
    ];
  }
}
