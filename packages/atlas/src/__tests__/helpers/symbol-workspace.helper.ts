import { TypeScriptAPI } from '#src/common/compiler';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModuleKind, ModuleResolutionKind } from 'typescript/async';

/** The kinds of export a package of the workspace holds, each spelled so that its declaration is on a line of its own. */
const KINDS = [
  (name: string) => {
    return `export function ${name}(value: string): string {\n  return value;\n}`;
  },
  (name: string) => {
    return `export class ${name} {\n  run(): void {}\n}`;
  },
  (name: string) => {
    return `export interface ${name} {\n  id: number;\n}`;
  },
  (name: string) => {
    return `export type ${name} = { id: number };`;
  },
  (name: string) => {
    return `export const ${name} = { id: 1 };`;
  },
  (name: string) => {
    return `export enum ${name} {\n  One = 1,\n}`;
  },
];

/** Exports of each package, enough to sample from. */
const PER_PACKAGE = 24;

/**
 * `core` also re-exports under other names: `BaseEntity` is spelled only in the entry, never where its class is declared;
 * `IConfigs` is spelled in the declaring file too.
 */
const ALIASES: Record<string, Record<string, string>> = {
  core: {
    'entity.ts': 'export class BaseRelationalEntity {\n  id = 0;\n}\n',
    'configs.ts':
      '/** Once named IConfigs. */\nexport interface IKernelConfigs {\n  name: string;\n}\n',
    'aliases.ts':
      "export { BaseRelationalEntity as BaseEntity } from './entity';\nexport type { IKernelConfigs as IConfigs } from './configs';\n",
  },
};

const ALIAS_EXPORTS: Record<string, string[]> = {
  core: ['./entity', './configs', './aliases'],
};

const write = (opts: { file: string; text: string }): void => {
  mkdirSync(dirname(opts.file), { recursive: true });
  writeFileSync(opts.file, opts.text);
};

/** One package: its sources, and the declarations and declaration maps the compiler emits from them. */
const writePackage = async (opts: { root: string; dir: string }): Promise<void> => {
  const folder = join(opts.root, 'packages', opts.dir);
  const modules = Array.from({ length: PER_PACKAGE }, (_, index) => {
    return {
      file: `item-${index}.ts`,
      // A comment of a varying length, so that a line number is never right by chance.
      text: `${'// filler\n'.repeat(index % 5)}${KINDS[index % KINDS.length]?.(`${opts.dir}Item${index}`) ?? ''}\n`,
    };
  });
  const sources: Record<string, string> = {
    ...Object.fromEntries(
      modules.map((module) => {
        return [module.file, module.text];
      }),
    ),
    ...ALIASES[opts.dir],
  };
  const exported = [
    ...modules.map((module) => {
      return `./${module.file.replace(/\.ts$/, '')}`;
    }),
    ...(ALIAS_EXPORTS[opts.dir] ?? []),
  ];

  sources['index.ts'] = exported
    .map((path) => {
      return `export * from '${path}';\n`;
    })
    .join('');

  const sourceFiles = Object.entries(sources);

  for (const [file, text] of sourceFiles) {
    write({ file: join(folder, 'src', file), text });
  }

  write({
    file: join(folder, 'package.json'),
    text: JSON.stringify({
      name: `@fixture/${opts.dir}`,
      version: '1.0.0',
      exports: { '.': { types: './dist/cjs/index.d.ts' } },
    }),
  });

  await TypeScriptAPI.scoped({
    task: async (api) => {
      const program = await api.createProgram(
        Object.keys(sources).map((file) => {
          return join(folder, 'src', file);
        }),
        {
          declaration: true,
          declarationMap: true,
          emitDeclarationOnly: true,
          rootDir: join(folder, 'src'),
          outDir: join(folder, 'dist', 'cjs'),
          strict: true,
          types: [],
          module: ModuleKind.ESNext,
          moduleResolution: ModuleResolutionKind.Bundler,
        },
      );

      await program.emit();
    },
  });
};

/** A built workspace of three packages in a temp folder, the same on every machine. */
export class SymbolWorkspace {
  static readonly PACKAGES = ['core', 'helpers', 'kernel'];

  static async create(): Promise<{ root: string; remove: () => void }> {
    const root = mkdtempSync(join(tmpdir(), 'atlas-symbol-workspace-'));

    for (const dir of SymbolWorkspace.PACKAGES) {
      await writePackage({ root, dir });
    }

    return {
      root,
      remove: () => {
        return rmSync(root, { recursive: true, force: true });
      },
    };
  }
}
