import { VulcanError } from '@venizia/vulcan-okf';
import { existsSync } from 'node:fs';
import type { Declaration, SourceFile } from 'typescript/ast';
import type { Checker, Program, Symbol as TsSymbol } from 'typescript/async';
import { ModuleKind, ModuleResolutionKind, SymbolFlags } from 'typescript/async';
import { TypeScriptAPI } from './compiler.ts';

/** An entry's module symbol and the checker that resolves it. */
interface IDeclarationModule {
  checker: Checker;
  moduleSymbol: TsSymbol;
}

/** What a symbol stands for, its aliases followed, and where it is declared. */
export interface IDeclarationTarget {
  symbol: TsSymbol;
  declarations: Declaration[];
  /** The first declaration: the one a record is read from. */
  declaration: Declaration | undefined;
}

/**
 * One TypeScript program over every entry of a run: a program per entry re-parsed the shared
 * dependency graph each time, which is where nearly all of a generator's time went.
 */
export class DeclarationProgram {
  /** One answer per symbol: a run asks about the same type hundreds of times, and each ask is a round trip. */
  private readonly targets = new Map<number, Promise<IDeclarationTarget>>();

  private constructor(
    private readonly program: Program,
    private readonly scope: string,
  ) {}

  /** Opens the compiler process when none is open: the caller closes it (`TypeScriptAPI.scoped`), or its server does. */
  static async create(opts: { files: string[]; scope: string }): Promise<DeclarationProgram> {
    const missing = opts.files.find((file) => {
      return !existsSync(file);
    });

    if (missing !== undefined) {
      throw VulcanError.of({
        message: `[${opts.scope}] ${missing} does not exist - build the package first`,
      });
    }

    const api = await TypeScriptAPI.open();
    const program = await api.createProgram(opts.files, {
      skipLibCheck: true,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler,
    });

    return new DeclarationProgram(program, opts.scope);
  }

  get checker(): Checker {
    return this.program.getProject().checker;
  }

  async moduleOf(opts: { file: string }): Promise<IDeclarationModule> {
    const source = await this.program.getSourceFile(opts.file);
    const moduleSymbol = await this.symbolOf({ source });

    if (!moduleSymbol) {
      throw VulcanError.of({ message: `[${this.scope}] ${opts.file} is not a module` });
    }

    return { checker: this.checker, moduleSymbol };
  }

  targetOf(opts: { symbol: TsSymbol }): Promise<IDeclarationTarget> {
    const known = this.targets.get(opts.symbol.id);

    if (known !== undefined) {
      return known;
    }

    const target = this.readTarget(opts);

    this.targets.set(opts.symbol.id, target);

    return target;
  }

  private async readTarget(opts: { symbol: TsSymbol }): Promise<IDeclarationTarget> {
    const symbol = await this.followed(opts);
    const declarations = await this.declarationsOf({ symbol });

    return { symbol, declarations, declaration: declarations[0] };
  }

  private async symbolOf(opts: { source: SourceFile | undefined }): Promise<TsSymbol | undefined> {
    if (opts.source === undefined) {
      return undefined;
    }

    return this.checker.getSymbolAtLocation(opts.source);
  }

  private async followed(opts: { symbol: TsSymbol }): Promise<TsSymbol> {
    if (opts.symbol.flags & SymbolFlags.Alias) {
      return this.checker.getAliasedSymbol(opts.symbol);
    }

    return opts.symbol;
  }

  /** The declarations of a symbol as nodes: the checker hands out handles, and a node is read from one. */
  async declarationsOf(opts: { symbol: TsSymbol }): Promise<Declaration[]> {
    const project = this.program.getProject();
    const nodes = await Promise.all(
      opts.symbol.declarations.map((handle) => {
        return handle.resolve(project);
      }),
    );

    return nodes.filter((node): node is Declaration => {
      return node !== undefined;
    });
  }
}
