#!/usr/bin/env bun
/**
 * Symbol table for the Atlas `symbol` tool: every exported symbol of every package `exports`
 * entry, with the kind the public surface records plus a one-line signature and the `file:line`
 * of the declaration in `src/`. Read from the built `.d.ts`, so the packages must be built first.
 * Usage: vulcan atlas symbols
 */
import { TypeScriptAPI } from '#src/common/compiler';
import { DeclarationProgram } from '#src/common/declaration-program';
import { PackageEntries } from '#src/common/package-entries';
import { PROJECT_ROOT } from '#src/common/project';
import { ProjectConfig } from '#src/common/project-config';
import { TextValue } from '#src/common/text';
import type { IPackageEntries } from '#src/common/types';
import { PublicSurface } from '#src/surface/index';
import { BunFormatter, StderrLogger } from '@venizia/vulcan-okf';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import {
  getNameOfDeclaration,
  isClassDeclaration,
  isEnumDeclaration,
  isExportSpecifier,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isNamespaceExport,
  isSourceFile,
  isTypeAliasDeclaration,
  isVariableStatement,
} from 'typescript/ast';
import type {
  Declaration,
  Node,
  NodeArray,
  SourceFile,
  SyntaxKind,
  TypeParameterDeclaration,
} from 'typescript/ast';
import { SymbolFlags } from 'typescript/async';
import type { RetainedSourceFile, Symbol as TsSymbol } from 'typescript/async';
import type { ISymbolRecord, ISymbolTable } from './common/index.ts';
import { DeclarationText } from './declaration-text.ts';
import { NamespaceText } from './namespace-text.ts';
import { SymbolShape } from './shape.ts';
import { SourceSignature } from './source-signature.ts';
import { ThirdParty } from './third-party.ts';

const SIGNATURE_MAX_CHARS = 300;

interface ILocation {
  file: string;
  line: number;
}

/** One decoded source-map segment: where a generated column came from in the original source. */
interface IMappingSegment {
  generatedColumn: number;
  sourceIndex: number;
  sourceLine: number;
  sourceColumn: number;
}

/** What one run reads once and shares: decoded declaration maps and parsed source files. */
interface IRunCaches {
  maps: Map<string, IDeclarationMap | undefined>;
  sources: Map<string, Promise<RetainedSourceFile>>;
}

interface IDeclarationMap {
  sources: string[];
  lines: IMappingSegment[][];
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const BASE64_INDEX = new Map<string, number>(
  BASE64_ALPHABET.split('').map((char, at) => {
    return [char, at];
  }),
);

const CONTINUATION_BIT = 32;

const VALUE_MASK = 31;

/** One base64 VLQ field: five value bits per character, the sixth marking "another character follows". */
const decodeField = (opts: { text: string; at: number }): { value: number; at: number } => {
  let { at } = opts;
  let shift = 0;
  let value = 0;
  let digit = CONTINUATION_BIT;

  while ((digit & CONTINUATION_BIT) !== 0 && at < opts.text.length) {
    digit = BASE64_INDEX.get(opts.text[at]) ?? 0;
    at += 1;
    value += (digit & VALUE_MASK) * Math.pow(2, shift);
    shift += 5;
  }

  const negative = (value & 1) === 1;
  const magnitude = Math.floor(value / 2);

  return { value: negative ? -magnitude : magnitude, at };
};

/**
 * The `mappings` field, one array per generated line. Only `generatedColumn` restarts on a new
 * line; the source index, line and column accumulate across the whole string.
 */
const decodeMappings = (mappings: string): IMappingSegment[][] => {
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;

  return mappings.split(';').map((line) => {
    const segments: IMappingSegment[] = [];
    let generatedColumn = 0;

    const fields = line.split(',');

    for (const field of fields) {
      if (field.length === 0) {
        continue;
      }

      const values: number[] = [];
      let at = 0;

      while (at < field.length) {
        const decoded = decodeField({ text: field, at });

        values.push(decoded.value);
        at = decoded.at;
      }

      generatedColumn += values[0] ?? 0;

      if (values.length < 4) {
        continue;
      }

      sourceIndex += values[1];
      sourceLine += values[2];
      sourceColumn += values[3];
      segments.push({ generatedColumn, sourceIndex, sourceLine, sourceColumn });
    }

    return segments;
  });
};

/** Windows separators never reach a generated file - every recorded path is POSIX. */
const toPosix = (path: string): string => {
  return path.split('\\').join('/');
};

const repoRelative = (opts: { repoRoot: string; path: string }): string => {
  return toPosix(relative(opts.repoRoot, opts.path));
};

/** The declaration node whose name the record is filed under; a node with no name locates itself. */
const namedNodeOf = (declaration: Declaration): Node => {
  return getNameOfDeclaration(declaration) ?? declaration;
};

export class AtlasSymbols {
  /** What one run keeps: runs that overlap each read their own, so none clears what another still uses. */
  private static readonly runs = new WeakMap<DeclarationProgram, IRunCaches>();
  /** Every missing entry already named: an unbuilt package is read again on every question. */
  private static readonly warnedMissing = new Set<string>();

  static async render(opts: { repoRoot?: string; packages?: string[] } = {}): Promise<string> {
    const project = ProjectConfig.hasAtlasProject() ? ProjectConfig.readAtlasProject() : undefined;
    const repoRoot = opts.repoRoot ?? project?.root ?? PROJECT_ROOT;
    const packages =
      opts.packages ??
      ProjectConfig.livePackageDirs({ project: project ?? ProjectConfig.readAtlasProject() });
    const read = packages.map((dir) => {
      return PackageEntries.readDirectory({
        directory: resolve(repoRoot, ProjectConfig.packagePathOf({ project, dir })),
        name: dir,
      });
    });
    const symbols = await AtlasSymbols.recordsOf({ repoRoot, packages: read });
    const table: ISymbolTable = {
      generatedFrom: 'dist',
      packages,
      symbols,
      // The names a tool may be asked by: each package's npm name, from its manifest, and its aliases.
      packageMap: packages.map((dir, index) => {
        return {
          dir,
          name: read[index].manifest.name,
          aliases:
            project?.packages.find((entry) => {
              return entry.dir === dir;
            })?.aliases ?? [],
        };
      }),
    };

    return BunFormatter.format({
      text: `${JSON.stringify(table, null, 2)}\n`,
      file: 'symbols.json',
      root: repoRoot,
    });
  }

  /**
   * Every exported symbol of the given packages' `exports` entries, sorted - read from their
   * declaration files, wherever the packages live. Paths are relative to `repoRoot`.
   */
  static recordsOf(opts: {
    repoRoot: string;
    packages: IPackageEntries[];
  }): Promise<ISymbolRecord[]> {
    return TypeScriptAPI.scoped({
      task: () => {
        return AtlasSymbols.readRecords(opts);
      },
    });
  }

  private static async readRecords(opts: {
    repoRoot: string;
    packages: IPackageEntries[];
  }): Promise<ISymbolRecord[]> {
    const packages = opts.packages.map((item) => {
      return {
        ...item,
        entries: item.entries.filter((entry) => {
          return AtlasSymbols.isEntryBuilt({
            repoRoot: opts.repoRoot,
            packageName: item.manifest.name,
            entry,
          });
        }),
      };
    });
    const program = await DeclarationProgram.create({
      files: packages.flatMap((item) => {
        return item.entries.map((entry) => {
          return entry.file;
        });
      }),
      scope: 'atlas-symbols',
    });

    try {
      const records = await AtlasSymbols.symbolsOfPackages({
        program,
        repoRoot: opts.repoRoot,
        packages,
      });

      return records.sort(AtlasSymbols.compare);
    } finally {
      // What is read here is read for this call: a rebuilt map or an edited source must show on the next one.
      await AtlasSymbols.releaseCaches({ program });
    }
  }

  private static cachesOf(opts: { program: DeclarationProgram }): IRunCaches {
    const known = AtlasSymbols.runs.get(opts.program);

    if (known !== undefined) {
      return known;
    }

    const created: IRunCaches = { maps: new Map(), sources: new Map() };

    AtlasSymbols.runs.set(opts.program, created);

    return created;
  }

  /** Releases the parsed sources of a run, one by one: a parse that failed is named in the log, it never hides the error of the run. */
  private static async releaseCaches(opts: { program: DeclarationProgram }): Promise<void> {
    const { sources } = AtlasSymbols.cachesOf({ program: opts.program });
    const leases = [...sources.values()];

    AtlasSymbols.runs.delete(opts.program);
    await Promise.all(
      leases.map(async (lease) => {
        try {
          const retained = await lease;

          await retained.dispose();
        } catch (error) {
          StderrLogger.get(AtlasSymbols.name)
            .for('releaseCaches')
            .debug('a parsed source did not release cleanly | error: %s', error);
        }
      }),
    );
  }

  /** `packages/x/dist/cjs/y.d.ts` (or `dist/esm`, or a flat `dist`) as `packages/x/src/y.ts`; `undefined` when the path has no `dist` segment at all. */
  static sourcePathOf(opts: { distPath: string }): string | undefined {
    const matched = opts.distPath.match(/^(.*)\/dist\/(?:cjs\/|esm\/)?(.*)$/);

    if (!matched) {
      return undefined;
    }

    return `${matched[1]}/src/${matched[2].replace(/\.d\.([mc]?ts)$/, '.$1')}`;
  }

  /** One line, whitespace collapsed, no `export`/`declare` modifier, no trailing semicolon, at most 300 characters. */
  static collapseSignature(opts: { text: string }): string {
    const collapsed = opts.text
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^export\s+/, '')
      .replace(/^declare\s+/, '')
      .replace(/;$/, '')
      .trim();

    return collapsed.length > SIGNATURE_MAX_CHARS
      ? collapsed.slice(0, SIGNATURE_MAX_CHARS)
      : collapsed;
  }

  /**
   * Whether an entry's declaration file exists. A missing one is a packaging bug of that entry
   * alone - its siblings still answer - so it is skipped and named once per process, not thrown.
   */
  private static isEntryBuilt(opts: {
    repoRoot: string;
    packageName: string;
    entry: IPackageEntries['entries'][number];
  }): boolean {
    const { repoRoot, packageName, entry } = opts;

    if (existsSync(entry.file)) {
      return true;
    }

    const path = repoRelative({ repoRoot, path: entry.file });
    const message = `skipped an export whose declaration file is missing | package: ${packageName} | subpath: ${entry.subpath} | path: ${path}`;

    AtlasSymbols.warnOnce({ message });

    return false;
  }

  /** A skipped entry is said once per process - an unbuilt package fails every reload the same way. */
  private static warnOnce(opts: { message: string }): void {
    if (!AtlasSymbols.warnedMissing.has(opts.message)) {
      AtlasSymbols.warnedMissing.add(opts.message);
      StderrLogger.get(AtlasSymbols.name).for('recordsOf').warn(opts.message);
    }
  }

  /** Package, then subpath, then name - code-point order, so the file is byte-identical on every machine. */
  private static compare(left: ISymbolRecord, right: ISymbolRecord): number {
    const keyOf = (record: ISymbolRecord): string => {
      return `${record.package}\u0000${record.subpath}\u0000${record.name}`;
    };

    const leftKey = keyOf(left);
    const rightKey = keyOf(right);

    if (leftKey === rightKey) {
      return 0;
    }

    return leftKey < rightKey ? -1 : 1;
  }

  /** Every entry in order; one the compiler cannot read as a module (a script .d.ts, say) is skipped like a missing one: it never takes the package's other entries, or the store, down with it. */
  private static async symbolsOfPackages(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    packages: IPackageEntries[];
  }): Promise<ISymbolRecord[]> {
    const records: ISymbolRecord[] = [];

    for (const item of opts.packages) {
      for (const entry of item.entries) {
        try {
          const entryRecords = await AtlasSymbols.entrySymbolsOf({
            program: opts.program,
            repoRoot: opts.repoRoot,
            packageName: item.manifest.name,
            subpath: entry.subpath,
            file: entry.file,
          });

          records.push(...entryRecords);
        } catch (error) {
          AtlasSymbols.warnOnce({
            message: `skipped an export whose declaration file could not be read | package: ${item.manifest.name} | subpath: ${entry.subpath} | path: ${repoRelative({ repoRoot: opts.repoRoot, path: entry.file })} | error: ${TextValue.messageOf({ error })}`,
          });
        }
      }
    }

    return records;
  }

  /** Where an export is declared; an export with no declaration is filed at the start of its entry. */
  private static async locationOrEntry(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    declaration: Declaration | undefined;
    file: string;
  }): Promise<ILocation> {
    if (opts.declaration === undefined) {
      return { file: repoRelative({ repoRoot: opts.repoRoot, path: opts.file }), line: 1 };
    }

    return AtlasSymbols.locationOf({
      program: opts.program,
      repoRoot: opts.repoRoot,
      declaration: opts.declaration,
    });
  }

  private static async entrySymbolsOf(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    packageName: string;
    subpath: string;
    file: string;
  }): Promise<ISymbolRecord[]> {
    const { repoRoot, packageName, subpath, file, program } = opts;
    const { checker, moduleSymbol } = await program.moduleOf({ file });

    const specifier = subpath === '.' ? packageName : `${packageName}${subpath.slice(1)}`;
    const exported = await checker.getExportsOfModule(moduleSymbol);

    return Promise.all(
      exported.map(async (symbol) => {
        const { symbol: resolved, declaration } = await program.targetOf({ symbol });
        const location = await AtlasSymbols.locationOrEntry({
          program,
          repoRoot,
          declaration,
          file,
        });

        const isExternal = ThirdParty.isThirdParty({ repoRoot, path: location.file });
        const isQuoted = declaration !== undefined && !isExternal && !isSourceFile(declaration);
        const [text, exportDoc, category] = await Promise.all([
          isQuoted
            ? AtlasSymbols.textOf({ declaration, program, name: symbol.name })
            : Promise.resolve(undefined),
          AtlasSymbols.exportDocOf({ symbol, program }),
          PublicSurface.categoryOf({ program, symbol }),
        ]);
        const doc =
          exportDoc !== '' && (text === undefined || text.doc === '') ? exportDoc : text?.doc;
        const record: ISymbolRecord = {
          name: symbol.name,
          package: packageName,
          subpath,
          specifier,
          category,
          file: location.file,
          line: location.line,
          signature: declaration
            ? AtlasSymbols.collapseSignature({
                text: AtlasSymbols.isValueBearing({ declaration })
                  ? SourceSignature.of({ declaration, name: symbol.name })
                  : AtlasSymbols.signatureOf({ declaration }),
              })
            : '',
          ...(declaration ? { shape: SymbolShape.of({ declaration }) } : {}),
          ...(text === undefined ? {} : { declaration: text.declaration, uses: text.uses }),
          ...(doc === undefined ? {} : { doc }),
        };

        if (isExternal) {
          return { ...record, external: true };
        }

        const namespace = await NamespaceText.fieldsOf({ repoRoot, program, symbol, resolved });

        return { ...record, ...namespace };
      }),
    );
  }

  /**
   * The TSDoc written on the export statement itself (`export * as X from`, `export { X } from`); empty for a
   * symbol declared where it is exported. It is the doc of a namespace export, and of a re-export whose target has none.
   */
  private static async exportDocOf(opts: {
    symbol: TsSymbol;
    program: DeclarationProgram;
  }): Promise<string> {
    const [own] = await opts.program.declarationsOf({ symbol: opts.symbol });

    if (
      own === undefined ||
      !(opts.symbol.flags & SymbolFlags.Alias) ||
      !(isNamespaceExport(own) || isExportSpecifier(own))
    ) {
      return '';
    }

    return DeclarationText.docOf({ declaration: own });
  }

  /**
   * The text a record keeps of its declaration. In a `.d.ts` it is the declaration itself; in a source file the
   * statement holds bodies, so a record keeps its signature and the TSDoc above it.
   */
  private static async textOf(opts: {
    declaration: Declaration;
    program: DeclarationProgram;
    name: string;
  }): Promise<{ declaration: string; doc: string; uses: string[] }> {
    if (opts.declaration.getSourceFile().isDeclarationFile) {
      return DeclarationText.of(opts);
    }

    return {
      declaration: AtlasSymbols.collapseSignature({
        text: SourceSignature.of({ declaration: opts.declaration, name: opts.name }),
      }),
      doc: DeclarationText.docOf({ declaration: opts.declaration }),
      uses: [],
    };
  }

  /**
   * Whether the declaration can hold a value that must not be quoted: it is written in a source file, or it is a
   * whole module (`export * as ns`), whose text is the file.
   */
  private static isValueBearing(opts: { declaration: Declaration }): boolean {
    return isSourceFile(opts.declaration) || !opts.declaration.getSourceFile().isDeclarationFile;
  }

  /**
   * The declaration map wins - it names the source file and the exact line the compiler emitted
   * from. Without one, path arithmetic maps `dist` onto `src` and keeps the `.d.ts` line; when
   * even that source file is missing, the `dist`-relative path stays, never a guessed source.
   */
  private static async locationOf(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    declaration: Declaration;
  }): Promise<ILocation> {
    const { program, repoRoot, declaration } = opts;
    const sourceFile = declaration.getSourceFile();
    const start = namedNodeOf(declaration).getStart(sourceFile);
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(start);

    const mapped = AtlasSymbols.mappedLocationOf({
      program,
      repoRoot,
      declarationPath: sourceFile.fileName,
      line,
      character,
    });

    if (mapped) {
      return mapped;
    }

    const distPath = repoRelative({ repoRoot, path: sourceFile.fileName });
    const sourcePath = AtlasSymbols.existingSourceOf({ repoRoot, distPath });

    if (sourcePath) {
      const declared = await AtlasSymbols.declaredLineOf({
        program,
        repoRoot,
        sourcePath,
        declaration,
      });

      return {
        file: sourcePath,
        // A line of the `.d.ts` is no line of the source: a name the source does not declare by itself starts the file.
        line: declared ?? 1,
      };
    }

    return { file: distPath, line: line + 1 };
  }

  /** The source file a `dist` declaration file was built from: a `.d.ts` comes from a `.ts` or a `.tsx`. */
  private static existingSourceOf(opts: {
    repoRoot: string;
    distPath: string;
  }): string | undefined {
    const sourcePath = AtlasSymbols.sourcePathOf({ distPath: opts.distPath });

    if (sourcePath === undefined) {
      return undefined;
    }

    const candidates = sourcePath.endsWith('.ts') ? [sourcePath, `${sourcePath}x`] : [sourcePath];

    return candidates.find((candidate) => {
      return existsSync(resolve(opts.repoRoot, candidate));
    });
  }

  /**
   * The line of the declared name in the source, when no declaration map says it: the source file is parsed once, and
   * the declaration is the one of the same form and name at the same rank as in the `.d.ts` (a class and an interface
   * of one name, or overloads of one function, are told apart by form and rank). `undefined` when the name is not a
   * top-level declaration of both files; the caller then starts the source file, it never keeps a line of the `.d.ts`.
   */
  private static async declaredLineOf(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    sourcePath: string;
    declaration: Declaration;
  }): Promise<number | undefined> {
    const name = getNameOfDeclaration(opts.declaration);

    if (name === undefined || !isIdentifier(name)) {
      return undefined;
    }

    const rank = AtlasSymbols.declarationsNamed({
      file: opts.declaration.getSourceFile(),
      name: name.text,
      kind: opts.declaration.kind,
    }).indexOf(opts.declaration);

    if (rank < 0) {
      return undefined;
    }

    const source = await AtlasSymbols.parsedSourceOf({
      program: opts.program,
      path: resolve(opts.repoRoot, opts.sourcePath),
    });
    const found = AtlasSymbols.declarationsNamed({
      file: source,
      name: name.text,
      kind: opts.declaration.kind,
    })[rank];

    if (found === undefined) {
      return undefined;
    }

    return source.getLineAndCharacterOfPosition(namedNodeOf(found).getStart(source)).line + 1;
  }

  /** The top-level declarations of `file` that are `name` of `kind`, in source order. */
  private static declarationsNamed(opts: {
    file: SourceFile;
    name: string;
    kind: SyntaxKind;
  }): Declaration[] {
    const topLevel = opts.file.statements.flatMap((statement): Declaration[] => {
      return isVariableStatement(statement)
        ? [...statement.declarationList.declarations]
        : isClassDeclaration(statement) ||
            isInterfaceDeclaration(statement) ||
            isFunctionDeclaration(statement) ||
            isTypeAliasDeclaration(statement) ||
            isEnumDeclaration(statement) ||
            isModuleDeclaration(statement)
          ? [statement]
          : [];
    });

    return topLevel.filter((declaration) => {
      const declaredName = getNameOfDeclaration(declaration);

      return (
        declaration.kind === opts.kind &&
        declaredName !== undefined &&
        isIdentifier(declaredName) &&
        declaredName.text === opts.name
      );
    });
  }

  /** A source file parsed once: a package's entry asks it for hundreds of names. Released with the maps, after the run. */
  private static async parsedSourceOf(opts: {
    program: DeclarationProgram;
    path: string;
  }): Promise<SourceFile> {
    const { sources } = AtlasSymbols.cachesOf({ program: opts.program });
    const cached = sources.get(opts.path);

    if (cached) {
      const retained = await cached;

      return retained.sourceFile;
    }

    const api = await TypeScriptAPI.open();
    const parsed = api.createSourceFile(opts.path, readFileSync(opts.path, 'utf8'), {});

    sources.set(opts.path, parsed);

    const retained = await parsed;

    return retained.sourceFile;
  }

  private static mappedLocationOf(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    declarationPath: string;
    line: number;
    character: number;
  }): ILocation | undefined {
    const map = AtlasSymbols.declarationMapOf({
      program: opts.program,
      path: `${opts.declarationPath}.map`,
    });
    const segments = map?.lines[opts.line];

    if (!map || !segments || segments.length === 0) {
      return undefined;
    }

    // The last segment starting at or before the name's column; a name inside a segment shares it.
    const covering = segments.filter((segment) => {
      return segment.generatedColumn <= opts.character;
    });
    const segment = covering[covering.length - 1] ?? segments[0];
    const sourceName = map.sources[segment.sourceIndex];

    if (sourceName === undefined) {
      return undefined;
    }

    const sourcePath = resolve(dirname(opts.declarationPath), sourceName);

    if (!existsSync(sourcePath)) {
      return undefined;
    }

    return {
      file: repoRelative({ repoRoot: opts.repoRoot, path: sourcePath }),
      line: segment.sourceLine + 1,
    };
  }

  /** Decoded once per `.d.ts.map` in a run: one package's entry re-reads the same map for hundreds of symbols. */
  private static declarationMapOf(opts: {
    program: DeclarationProgram;
    path: string;
  }): IDeclarationMap | undefined {
    const { maps } = AtlasSymbols.cachesOf({ program: opts.program });

    if (maps.has(opts.path)) {
      return maps.get(opts.path);
    }

    const decoded = existsSync(opts.path)
      ? AtlasSymbols.decodeDeclarationMap({ path: opts.path })
      : undefined;

    maps.set(opts.path, decoded);

    return decoded;
  }

  private static decodeDeclarationMap(opts: { path: string }): IDeclarationMap | undefined {
    const parsed: { sources?: string[]; mappings?: string } = JSON.parse(
      readFileSync(opts.path, 'utf8'),
    );

    if (!parsed.sources || parsed.mappings === undefined) {
      return undefined;
    }

    return { sources: parsed.sources, lines: decodeMappings(parsed.mappings) };
  }

  /**
   * The declaration without its body: a class or interface keeps its heritage clause, a type alias
   * and an enum keep their head, everything else is already bodiless in a `.d.ts`.
   */
  private static signatureOf(opts: { declaration: Declaration }): string {
    const { declaration } = opts;
    const sourceFile = declaration.getSourceFile();

    const textOf = (node?: Node): string => {
      return node ? node.getText(sourceFile) : '';
    };

    const parametersOf = (parameters?: NodeArray<TypeParameterDeclaration>): string => {
      return parameters && parameters.length > 0 ? `<${parameters.map(textOf).join(', ')}>` : '';
    };

    if (isClassDeclaration(declaration) || isInterfaceDeclaration(declaration)) {
      const keyword = isClassDeclaration(declaration) ? 'class' : 'interface';
      const heritage = (declaration.heritageClauses ?? []).map(textOf).join(' ');
      const head = `${keyword} ${textOf(declaration.name)}${parametersOf(declaration.typeParameters)}`;

      return heritage.length > 0 ? `${head} ${heritage}` : head;
    }

    if (isTypeAliasDeclaration(declaration)) {
      // The right-hand side IS the alias; without it a record says nothing `kind` did not.
      const head = `type ${textOf(declaration.name)}${parametersOf(declaration.typeParameters)}`;

      return `${head} = ${textOf(declaration.type)}`;
    }

    if (isEnumDeclaration(declaration)) {
      return `enum ${textOf(declaration.name)}`;
    }

    if (isModuleDeclaration(declaration)) {
      return `namespace ${textOf(declaration.name)}`;
    }

    return textOf(declaration);
  }
}
