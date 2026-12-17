import {
  BaseService,
  BindingKeys,
  BindingNamespaces,
  BindingScopes,
  CoreBindings,
  inject,
  service,
} from '@venizia/ignis';
import { LoggerFactory } from '@venizia/ignis-helpers';
import { TextValue } from '@venizia/vulcan/board';
import { BoardOpenFile } from './open-file.ts';
import { BoardBindings } from './run.ts';
import type { IBoardRun } from './run.ts';

const logger = LoggerFactory.getLogger(['board']);

/**
 * The page for the program that opens the browser (`--open`): a file in a folder only its owner can enter, that sends
 * the browser to the address with the token. It is removed by the first request that carries the token, after
 * `openFileTtlMs` and when the application starts to stop; a new one removes the one before it.
 */
@service({ scope: BindingScopes.SINGLETON })
export class BoardOpenFileService extends BaseService {
  static readonly KEY = BindingKeys.build<BoardOpenFileService>({
    namespace: BindingNamespaces.SERVICE,
    key: BoardOpenFileService.name,
  });

  private file?: { directory: string; timer: ReturnType<typeof setTimeout> };

  constructor(
    @inject({ key: BoardBindings.RUN }) private readonly run: IBoardRun,
    @inject({ key: CoreBindings.APPLICATION_SHUTDOWN_SIGNAL })
    private readonly stopping: AbortSignal,
  ) {
    super({ scope: BoardOpenFileService.name });
    this.stopping.addEventListener(
      'abort',
      () => {
        return this.drop();
      },
      { once: true },
    );
  }

  /** The path of the page for `url`, or `undefined` when the run has no folder for it, it stops, or the file cannot be written. */
  open(opts: { url: string }): string | undefined {
    if (this.run.openFolder === undefined || this.stopping.aborted) {
      return undefined;
    }

    this.drop();

    try {
      const { path, directory } = BoardOpenFile.write({
        folder: this.run.openFolder,
        url: opts.url,
      });
      const timer = setTimeout(() => {
        return this.drop();
      }, this.run.openFileTtlMs);

      timer.unref();
      this.file = { directory, timer };

      return path;
    } catch (error) {
      logger.error(
        `cannot write the page that opens the browser: ${TextValue.messageOf({ error })}`,
      );

      return undefined;
    }
  }

  drop(): void {
    const { file } = this;

    if (file === undefined) {
      return;
    }

    this.file = undefined;
    clearTimeout(file.timer);

    try {
      BoardOpenFile.remove({ directory: file.directory });
    } catch (error) {
      logger.error(`cannot remove ${file.directory}: ${TextValue.messageOf({ error })}`);
    }
  }
}
