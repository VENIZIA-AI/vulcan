import { TypeScriptAPI } from '#src/common/compiler';
import { DeclarationProgram } from '#src/common/declaration-program';
import { PackageEntries } from '#src/common/package-entries';
import { PROJECT_ROOT } from '#src/common/project';
import { ProjectConfig } from '#src/common/project-config';
import type { IPackageEntries } from '#src/common/types';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
/**
 * Snapshot of every exported symbol (values and types) of every package `exports` entry, read
 * from the built `.d.ts` with the TypeScript compiler API. Records name and kind only - never a
 * signature, generics, class members or a type body - so a fresh snapshot does not prove a
 * signature is unchanged. `check` fails when a symbol appears, disappears or changes kind. Usage:
 * vulcan atlas surface gen|check
 */
import { SymbolFlags } from 'typescript/async';
import type { Symbol as TsSymbol } from 'typescript/async';

// Dependency order, so a diff reads bottom-up the way a release does.

interface IEntrySurface {
  entry: string;
  symbols: { name: string; category: string }[];
}

/** What `check` finds: the snapshot matches, differs from the built declarations, or was never committed. */
export class SurfaceVerdicts {
  static readonly FRESH = 'fresh';
  static readonly STALE = 'stale';
  static readonly MISSING = 'missing';
}

type TSurfaceVerdict = (typeof SurfaceVerdicts)[keyof typeof SurfaceVerdicts];

export class PublicSurface {
  /** The committed surface of the project. */
  static readonly OUTPUT = resolve(PROJECT_ROOT, '.agents/knowledge/reference/public-surface.md');

  static render(opts: { repoRoot?: string; packages?: string[] } = {}): Promise<string> {
    return TypeScriptAPI.scoped({
      task: () => {
        return PublicSurface.renderSurface(opts);
      },
    });
  }

  private static async renderSurface(
    opts: { repoRoot?: string; packages?: string[] } = {},
  ): Promise<string> {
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
    const program = await DeclarationProgram.create({
      files: read.flatMap((item) => {
        return item.entries.map((entry) => {
          return entry.file;
        });
      }),
      scope: 'public-surface',
    });
    const sections: string[] = [];

    // In order: the sections of a package are listed in dependency order.
    for (const item of read) {
      const section = await PublicSurface.renderPackage({ program, read: item });

      sections.push(section);
    }

    return [
      '---',
      'type: Reference',
      'title: Public surface',
      'description: Every exported symbol of every package exports entry, from the built .d.ts ' +
        '(generated).',
      'resource: packages',
      'tags: [reference, exports, api]',
      // okf gen owns no part of a file another generator writes: no contents list goes in here.
      'generated:',
      '  by: process:atlas-surface',
      '---',
      '',
      '> Generated from dist - do not edit; run `make surface-gen` after an intentional API ' +
        'change. A wave of the file split must leave this file untouched.',
      '',
      ...sections,
      '',
    ].join('\n');
  }

  /** Whether the committed snapshot matches the built declarations. A file that was never written is `missing`, not `stale`: there is no drift to look for. */
  static async verdict(
    opts: { repoRoot?: string; packages?: string[]; outputPath?: string } = {},
  ): Promise<TSurfaceVerdict> {
    const outputPath = opts.outputPath ?? PublicSurface.OUTPUT;

    if (!existsSync(outputPath)) {
      return SurfaceVerdicts.MISSING;
    }

    const expected = await PublicSurface.render({
      repoRoot: opts.repoRoot,
      packages: opts.packages,
    });
    const actual = readFileSync(outputPath, 'utf8');

    return PublicSurface.normalize(expected) === PublicSurface.normalize(actual)
      ? SurfaceVerdicts.FRESH
      : SurfaceVerdicts.STALE;
  }

  static async check(
    opts: { repoRoot?: string; packages?: string[]; outputPath?: string } = {},
  ): Promise<boolean> {
    const verdict = await PublicSurface.verdict(opts);

    return verdict === SurfaceVerdicts.FRESH;
  }

  private static async renderPackage(opts: {
    program: DeclarationProgram;
    read: IPackageEntries;
  }): Promise<string> {
    const { manifest } = opts.read;
    const surfaces = await Promise.all(
      opts.read.entries.map((item) => {
        return PublicSurface.surfaceOf({
          program: opts.program,
          entry: item.subpath,
          file: item.file,
        });
      }),
    );
    const lines = surfaces.flatMap((surface) => {
      const suffix = surface.entry === '.' ? '' : surface.entry.slice(1);

      return [
        `### \`${manifest.name}${suffix}\` (${surface.symbols.length})`,
        '',
        ...surface.symbols.map((symbol) => {
          return `- \`${symbol.name}\` ${symbol.category}`;
        }),
        '',
      ];
    });

    return [`## ${opts.read.name}`, '', ...lines].join('\n');
  }

  private static async surfaceOf(opts: {
    program: DeclarationProgram;
    entry: string;
    file: string;
  }): Promise<IEntrySurface> {
    const { checker, moduleSymbol } = await opts.program.moduleOf({ file: opts.file });
    const exported = await checker.getExportsOfModule(moduleSymbol);
    const symbols = await Promise.all(
      exported.map(async (symbol) => {
        const category = await PublicSurface.categoryOf({ program: opts.program, symbol });

        return { name: symbol.name, category };
      }),
    );

    return {
      entry: opts.entry,
      symbols: symbols.sort((left, right) => {
        return left.name.localeCompare(right.name);
      }),
    };
  }

  /** Public so `atlas-symbols.ts` records the same vocabulary this snapshot does, never a second one. */
  static async categoryOf(opts: {
    program: DeclarationProgram;
    symbol: TsSymbol;
  }): Promise<string> {
    const { symbol: resolved } = await opts.program.targetOf({ symbol: opts.symbol });
    const { flags } = resolved;

    if (flags & SymbolFlags.Class) {
      return 'class';
    }

    if (flags & SymbolFlags.Interface) {
      return 'interface';
    }

    if (flags & SymbolFlags.TypeAlias) {
      return 'type';
    }

    if (flags & SymbolFlags.Enum) {
      return 'enum';
    }

    if (flags & SymbolFlags.Function) {
      return 'function';
    }

    if (flags & SymbolFlags.Variable) {
      return 'const';
    }

    if (flags & SymbolFlags.Module) {
      return 'namespace';
    }

    return 'other';
  }

  private static normalize(text: string): string {
    return text
      .split('\n')
      .map((line) => {
        return line.replace(/\s+$/, '');
      })
      .join('\n')
      .trim();
  }
}
