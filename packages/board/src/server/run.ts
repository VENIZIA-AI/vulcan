import { BindingKeys } from '@venizia/ignis';
import type { BaseApplication } from '@venizia/ignis';
import type { IBoardData, IThemeTokens } from '@venizia/vulcan/board';

/** One `vulcan board serve`: what its gate, its controller and its services read. Bound once, before the application boots. */
export interface IBoardRun {
  token: string;
  /** The real path of the project root the board serves, named on every refusal. */
  root: string;
  /** The name of the address, accepted as Host and Origin beside 127.0.0.1 and localhost. */
  hostname: string;
  /** The folder that holds the event database (`vulz.db` and its log files) to watch. */
  dir: string;
  /** The folded board, as `vulcan board show` makes it. */
  collect: () => IBoardData;
  /** The design tokens of the page; default the default preset. */
  tokens?: IThemeTokens;
  /** A snapshot over this many bytes is sent as `{"tooLarge":true}`. */
  maxSnapshotBytes: number;
  /** The folder for the page `openFile` writes: the project's tmp folder. */
  openFolder?: string;
  /** How long that page stays when nothing reads the board. */
  openFileTtlMs: number;
}

/** The keys the board binds in its application. */
export class BoardBindings {
  static readonly RUN = BindingKeys.build<IBoardRun>({ namespace: 'board', key: 'run' });
  /** The application itself, for the stop route. */
  static readonly APPLICATION = BindingKeys.build<BaseApplication>({
    namespace: 'board',
    key: 'application',
  });
}
