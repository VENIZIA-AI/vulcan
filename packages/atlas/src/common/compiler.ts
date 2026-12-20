import { StderrLogger, VulcanError } from '@venizia/vulcan-okf';
import type { SourceFile } from 'typescript/ast';
import { API } from 'typescript/async';

/**
 * The TypeScript compiler atlas reads declarations with: the `typescript` 7 of atlas's own install, never the one of the
 * project being read (its main export carries no API in 7, and a project may keep another major for its own tests). It
 * is a child process, so it opens on first use, one per run, and closes with the run: an MCP server closes it with
 * itself, a one-shot command with `scoped`. `typescript/ast` (guards, enums) is plain code and needs no process.
 */
export class TypeScriptAPI {
  private static running: Promise<API> | undefined;
  private static shared = false;
  private static active = 0;

  /** The compiler process of this run, started by the first caller and shared by every other. */
  static open(): Promise<API> {
    TypeScriptAPI.running ??= TypeScriptAPI.start();

    return TypeScriptAPI.running;
  }

  /**
   * Marks the process as the run's: a server calls this once, so every task keeps one process instead of starting
   * its own, and calls `close` when it ends. The process still starts on first use.
   */
  static share(): void {
    TypeScriptAPI.shared = true;
  }

  /** Stops the process; a later `open` starts a new one. Safe to call when none is open. */
  static async close(): Promise<void> {
    const running = TypeScriptAPI.running;

    TypeScriptAPI.running = undefined;
    TypeScriptAPI.shared = false;

    if (running === undefined) {
      return;
    }

    try {
      const api = await running;

      await api.close();
    } catch (error) {
      StderrLogger.get(TypeScriptAPI.name)
        .for('close')
        .debug('the compiler process did not close cleanly | error: %s', error);
    }
  }

  /**
   * One task with the compiler. Unless the run shares its process (`share`), the process is closed when the last
   * task running ends, on an error too: tasks that overlap use one process, and none is left while nothing runs.
   */
  static async scoped<TResult>(opts: { task: (api: API) => Promise<TResult> }): Promise<TResult> {
    TypeScriptAPI.active += 1;

    try {
      const api = await TypeScriptAPI.open();
      const result = await opts.task(api);

      return result;
    } finally {
      TypeScriptAPI.active -= 1;

      if (!TypeScriptAPI.shared && TypeScriptAPI.active === 0) {
        await TypeScriptAPI.close();
      }
    }
  }

  /** The syntax tree of a text, handed to `use`: the tree is read without further requests and released after. */
  static async parse<TResult>(opts: {
    fileName: string;
    text: string;
    use: (source: SourceFile) => TResult | Promise<TResult>;
  }): Promise<TResult> {
    return TypeScriptAPI.scoped({
      task: async (api) => {
        const lease = await api.createSourceFile(opts.fileName, opts.text, {});

        try {
          const result = await opts.use(lease.sourceFile);

          return result;
        } finally {
          await lease.dispose();
        }
      },
    });
  }

  private static async start(): Promise<API> {
    const api = new API({ cwd: process.cwd() });

    try {
      // The process spawns on the first request: ask for something small so a missing binary fails here, with its name.
      await api.getDefaultFormatCodeSettings();
    } catch (error) {
      TypeScriptAPI.running = undefined;

      try {
        await api.close();
      } catch (closeError) {
        StderrLogger.get(TypeScriptAPI.name)
          .for('start')
          .debug('the compiler process did not close after a failed start | error: %s', closeError);
      }

      throw VulcanError.of({
        message: `atlas: the TypeScript 7 compiler process did not start - its native package @typescript/typescript-<os>-<cpu> comes as an optional dependency of typescript: install without omitting optional dependencies | error: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    return api;
  }
}
