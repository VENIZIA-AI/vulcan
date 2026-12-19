#!/usr/bin/env bun
/**
 * Symbol table for the Atlas `symbol` tool: every exported symbol of every package `exports`
 * entry, with the kind the public surface records plus a one-line signature and the `file:line`
 * of the declaration in `src/`. Read from the built `.d.ts`, so the packages must be built first.
 * Usage: vulcan atlas symbols
 */
import { TypeScriptCompiler } from '#src/common/compiler';
import { DeclarationProgram } from '#src/common/declaration-program';
import { BunFormatter } from '#src/common/format';
import { TextValue } from '#src/common/text';
import { StderrLogger } from '@venizia/vulcan-okf';
import { PackageEntries } from '#src/common/package-entries';
import type { IPackageEntries } from '#src/common/types';
import { ProjectConfig } from '#src/common/project-config';
import { PROJECT_ROOT } from '#src/common/project';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import type TypeScript from 'typescript';
import { PublicSurface } from '#src/surface/index';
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
const namedNodeOf = (declaration: TypeScript.Declaration): TypeScript.Node => {
  return TypeScriptCompiler.get().getNameOfDeclaration(declaration) ?? declaration;
};

export class AtlasSymbols {
  private static readonly maps = new Map<string, IDeclarationMap | undefined>();
  private static readonly parsedSources = new Map<string, TypeScript.SourceFile>();
  /** Every missing entry already named: an unbuilt package is read again on every question. */
  private static readonly warnedMissing = new Set<string>();

  static render(opts: { repoRoot?: string; packages?: string[] } = {}): string {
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
    const table: ISymbolTable = {
      generatedFrom: 'dist',
      packages,
      symbols: AtlasSymbols.recordsOf({ repoRoot, packages: read }),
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
    });
  }

  /**
   * Every exported symbol of the given packages' `exports` entries, sorted - read from their
   * declaration files, wherever the packages live. Paths are relative to `repoRoot`.
   */
  static recordsOf(opts: { repoRoot: string; packages: IPackageEntries[] }): ISymbolRecord[] {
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
    const program = DeclarationProgram.create({
      files: packages.flatMap((item) => {
        return item.entries.map((entry) => {
          return entry.file;
        });
      }),
      scope: 'atlas-symbols',
    });

    try {
      return packages
        .flatMap((item) => {
          return item.entries.flatMap((entry) => {
            // One entry the compiler cannot read as a module (a script .d.ts, say) is skipped like a
            // missing one: it never takes the package's other entries, or the store, down with it.
            try {
              return AtlasSymbols.entrySymbolsOf({
                program,
                repoRoot: opts.repoRoot,
                packageName: item.manifest.name,
                subpath: entry.subpath,
                file: entry.file,
              });
            } catch (error) {
              AtlasSymbols.warnOnce({
                message: `skipped an export whose declaration file could not be read | package: ${item.manifest.name} | subpath: ${entry.subpath} | path: ${repoRelative({ repoRoot: opts.repoRoot, path: entry.file })} | error: ${TextValue.messageOf({ error })}`,
              });

              return [];
            }
          });
        })
        .sort(AtlasSymbols.compare);
    } finally {
      // What is read here is read for this call: a rebuilt map or an edited source must show on the next one.
      AtlasSymbols.maps.clear();
      AtlasSymbols.parsedSources.clear();
    }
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

  private static entrySymbolsOf(opts: {
    program: DeclarationProgram;
    repoRoot: string;
    packageName: string;
    subpath: string;
    file: string;
  }): ISymbolRecord[] {
    const { repoRoot, packageName, subpath, file } = opts;
    const { checker, moduleSymbol } = opts.program.moduleOf({ file });

    const specifier = subpath === '.' ? packageName : `${packageName}${subpath.slice(1)}`;
    const exported = checker.getExportsOfModule(moduleSymbol);

    return exported.map((symbol) => {
      const resolved =
        symbol.flags & TypeScriptCompiler.get().SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol;
      const declaration = resolved.getDeclarations()?.[0];
      const location = declaration
        ? AtlasSymbols.locationOf({ repoRoot, declaration })
        : { file: repoRelative({ repoRoot, path: file }), line: 1 };

      const isExternal = ThirdParty.isThirdParty({ repoRoot, path: location.file });
      const text =
        declaration !== undefined &&
        !isExternal &&
        !TypeScriptCompiler.get().isSourceFile(declaration)
          ? AtlasSymbols.textOf({ declaration, checker, name: symbol.getName() })
          : undefined;
      const exportDoc = AtlasSymbols.exportDocOf({ symbol });
      const doc =
        exportDoc !== '' && (text === undefined || text.doc === '') ? exportDoc : text?.doc;
      const record: ISymbolRecord = {
        name: symbol.getName(),
        package: packageName,
        subpath,
        specifier,
        category: PublicSurface.categoryOf({ checker, symbol }),
        file: location.file,
        line: location.line,
        signature: declaration
          ? AtlasSymbols.collapseSignature({
              text: AtlasSymbols.isValueBearing({ declaration })
                ? SourceSignature.of({ declaration, name: symbol.getName() })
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

      return { ...record, ...NamespaceText.fieldsOf({ repoRoot, checker, symbol, resolved }) };
    });
  }

  /**
   * The TSDoc written on the export statement itself (`export * as X from`, `export { X } from`); empty for a
   * symbol declared where it is exported. It is the doc of a namespace export, and of a re-export whose target has none.
   */
  private static exportDocOf(opts: { symbol: TypeScript.Symbol }): string {
    const compiler = TypeScriptCompiler.get();
    const own = opts.symbol.getDeclarations()?.[0];

    if (
      own === undefined ||
      !(opts.symbol.flags & compiler.SymbolFlags.Alias) ||
      !(compiler.isNamespaceExport(own) || compiler.isExportSpecifier(own))
    ) {
      return '';
    }

    return DeclarationText.docOf({ declaration: own });
  }

  /**
   * The text a record keeps of its declaration. In a `.d.ts` it is the declaration itself; in a source file the
   * statement holds bodies, so a record keeps its signature and the TSDoc above it.
   */
  private static textOf(opts: {
    declaration: TypeScript.Declaration;
    checker: TypeScript.TypeChecker;
    name: string;
  }): { declaration: string; doc: string; uses: string[] } {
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
  private static isValueBearing(opts: { declaration: TypeScript.Declaration }): boolean {
    return (
      TypeScriptCompiler.get().isSourceFile(opts.declaration) ||
      !opts.declaration.getSourceFile().isDeclarationFile
    );
  }

  /**
   * The declaration map wins - it names the source file and the exact line the compiler emitted
   * from. Without one, path arithmetic maps `dist` onto `src` and keeps the `.d.ts` line; when
   * even that source file is missing, the `dist`-relative path stays, never a guessed source.
   */
  private static locationOf(opts: {
    repoRoot: string;
    declaration: TypeScript.Declaration;
  }): ILocation {
    const { repoRoot, declaration } = opts;
    const sourceFile = declaration.getSourceFile();
    const start = namedNodeOf(declaration).getStart(sourceFile);
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(start);

    const mapped = AtlasSymbols.mappedLocationOf({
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
      return {
        file: sourcePath,
        // A line of the `.d.ts` is no line of the source: a name the source does not declare by itself starts the file.
        line: AtlasSymbols.declaredLineOf({ repoRoot, sourcePath, declaration }) ?? 1,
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
  private static declaredLineOf(opts: {
    repoRoot: string;
    sourcePath: string;
    declaration: TypeScript.Declaration;
  }): number | undefined {
    const compiler = TypeScriptCompiler.get();
    const name = compiler.getNameOfDeclaration(opts.declaration);

    if (name === undefined || !compiler.isIdentifier(name)) {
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

    const source = AtlasSymbols.parsedSourceOf({ path: resolve(opts.repoRoot, opts.sourcePath) });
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
    file: TypeScript.SourceFile;
    name: string;
    kind: TypeScript.SyntaxKind;
  }): TypeScript.Declaration[] {
    const compiler = TypeScriptCompiler.get();
    const topLevel = opts.file.statements.flatMap((statement): TypeScript.Declaration[] => {
      return compiler.isVariableStatement(statement)
        ? [...statement.declarationList.declarations]
        : compiler.isClassDeclaration(statement) ||
            compiler.isInterfaceDeclaration(statement) ||
            compiler.isFunctionDeclaration(statement) ||
            compiler.isTypeAliasDeclaration(statement) ||
            compiler.isEnumDeclaration(statement) ||
            compiler.isModuleDeclaration(statement)
          ? [statement]
          : [];
    });

    return topLevel.filter((declaration) => {
      const declaredName = compiler.getNameOfDeclaration(declaration);

      return (
        declaration.kind === opts.kind &&
        declaredName !== undefined &&
        compiler.isIdentifier(declaredName) &&
        declaredName.text === opts.name
      );
    });
  }

  /** A source file parsed once: a package's entry asks it for hundreds of names. */
  private static parsedSourceOf(opts: { path: string }): TypeScript.SourceFile {
    const cached = AtlasSymbols.parsedSources.get(opts.path);

    if (cached) {
      return cached;
    }

    const compiler = TypeScriptCompiler.get();
    const parsed = compiler.createSourceFile(
      opts.path,
      readFileSync(opts.path, 'utf8'),
      compiler.ScriptTarget.Latest,
      true,
    );

    AtlasSymbols.parsedSources.set(opts.path, parsed);

    return parsed;
  }

  private static mappedLocationOf(opts: {
    repoRoot: string;
    declarationPath: string;
    line: number;
    character: number;
  }): ILocation | undefined {
    const map = AtlasSymbols.declarationMapOf({ path: `${opts.declarationPath}.map` });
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

  /** Decoded once per `.d.TypeScriptCompiler.get().map`: one package's entry re-reads the same map for hundreds of symbols. */
  private static declarationMapOf(opts: { path: string }): IDeclarationMap | undefined {
    if (AtlasSymbols.maps.has(opts.path)) {
      return AtlasSymbols.maps.get(opts.path);
    }

    const decoded = existsSync(opts.path)
      ? AtlasSymbols.decodeDeclarationMap({ path: opts.path })
      : undefined;

    AtlasSymbols.maps.set(opts.path, decoded);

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
  private static signatureOf(opts: { declaration: TypeScript.Declaration }): string {
    const { declaration } = opts;
    const sourceFile = declaration.getSourceFile();

    const textOf = (node?: TypeScript.Node): string => {
      return node ? node.getText(sourceFile) : '';
    };

    const parametersOf = (
      parameters?: TypeScript.NodeArray<TypeScript.TypeParameterDeclaration>,
    ): string => {
      return parameters && parameters.length > 0 ? `<${parameters.map(textOf).join(', ')}>` : '';
    };

    if (
      TypeScriptCompiler.get().isClassDeclaration(declaration) ||
      TypeScriptCompiler.get().isInterfaceDeclaration(declaration)
    ) {
      const keyword = TypeScriptCompiler.get().isClassDeclaration(declaration)
        ? 'class'
        : 'interface';
      const heritage = (declaration.heritageClauses ?? []).map(textOf).join(' ');
      const head = `${keyword} ${textOf(declaration.name)}${parametersOf(declaration.typeParameters)}`;

      return heritage.length > 0 ? `${head} ${heritage}` : head;
    }

    if (TypeScriptCompiler.get().isTypeAliasDeclaration(declaration)) {
      // The right-hand side IS the alias; without it a record says nothing `kind` did not.
      const head = `type ${textOf(declaration.name)}${parametersOf(declaration.typeParameters)}`;

      return `${head} = ${textOf(declaration.type)}`;
    }

    if (TypeScriptCompiler.get().isEnumDeclaration(declaration)) {
      return `enum ${textOf(declaration.name)}`;
    }

    if (TypeScriptCompiler.get().isModuleDeclaration(declaration)) {
      return `namespace ${textOf(declaration.name)}`;
    }

    return textOf(declaration);
  }
}
