import type { ISimpleCommand } from './common/index.ts';
import { ShellPrograms } from './shell-programs.ts';

/** The programs that put hooks of their own into the repository. `husky` does it however it is called. */
const INSTALLERS: ReadonlySet<string> = new Set(['lefthook', 'overcommit', 'pre-commit', 'prek']);

const ALWAYS = 'husky';

const INSTALLS: ReadonlySet<string> = new Set(['--install', '-i', 'add', 'install']);

/** The programs that run another by its name or path. */
const RUNNERS: ReadonlySet<string> = new Set([
  'bun',
  'bunx',
  'node',
  'npm',
  'npx',
  'pipx',
  'pnpm',
  'pnpx',
  'python',
  'python3',
  'uv',
  'uvx',
  'yarn',
]);

/** The words of a runner that stand between it and the program it runs. */
const BEFORE_PROGRAM: ReadonlySet<string> = new Set(['dlx', 'exec', 'run', 'tool', 'x']);

/** A hook installer, however it is run: by name, by path, through a package runner or as a Python module. */
export class HookInstallers {
  static isInstall(command: ISimpleCommand): boolean {
    const { name, args } = ShellPrograms.programOf({ command });
    const program = HookInstallers.nameOf({ word: name });
    const starts = RUNNERS.has(program)
      ? HookInstallers.programsOf({ args })
      : [{ name: program, rest: args }];

    return starts.some((start) => {
      return (
        start.name === ALWAYS ||
        (INSTALLERS.has(start.name) &&
          start.rest.some((word) => {
            return INSTALLS.has(word);
          }))
      );
    });
  }

  /** The words that may be the program a runner runs: the first one, and one after what may be the value of an option. */
  private static programsOf(opts: { args: string[] }): { name: string; rest: string[] }[] {
    const programs: { name: string; rest: string[] }[] = [];

    const indexedArgs = opts.args.entries();

    for (const [index, word] of indexedArgs) {
      if (word.startsWith('-') || BEFORE_PROGRAM.has(word)) {
        continue;
      }

      programs.push({ name: HookInstallers.nameOf({ word }), rest: opts.args.slice(index + 1) });

      const previous = opts.args[index - 1] ?? '';

      if (!previous.startsWith('-') || previous.includes('=')) {
        break;
      }
    }

    return programs;
  }

  /** A program by its name: no folder, no version, and a Python module's underscore as the dash of its command. */
  private static nameOf(opts: { word: string }): string {
    const base = ShellPrograms.basenameOf(opts);

    return base.replace(/(?!^)@.*$/, '').replaceAll('_', '-');
  }
}
