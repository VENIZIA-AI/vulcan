import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  BoardConstants,
  BoardFlags,
  BoardServe,
  BoardSettings,
  BoardStore,
  BoardStates,
  EventConstants,
  EventSettings,
  ExitCodes,
  FlowFoldConstants,
  ProviderTypes,
  TextValue,
  ThemeTokens,
} from '@venizia/vulcan/board';
import type {
  IBoardData,
  IBoardProvider,
  IFlowEvent,
  IFlowTokens,
  IThemeTokens,
} from '@venizia/vulcan/board';
import { BoardGithub } from '../hosts/github.ts';
import { BoardGitlab } from '../hosts/gitlab.ts';
import { BoardPage } from '../page/page.ts';

const SHARED_FLAGS = `[${BoardFlags.OPEN}] [${BoardFlags.SINCE} <date>] [${BoardFlags.REPO} owner/name]... [${BoardFlags.NO_GITHUB}]`;

const USAGE = `usage: vulcan board show [${BoardFlags.OUT} <file>] ${SHARED_FLAGS}\n       vulcan board ${BoardServe.COMMAND} [${BoardFlags.PORT} <n>] ${SHARED_FLAGS}`;

/** Starts the program that opens the browser; `target` is what it is given, `fallback` what a person is told to open if it fails. */
type TBoardOpener = (opts: { target: string; fallback: string }) => void;

interface IBoardArgs {
  serve: boolean;
  port: string | undefined;
  out: string | undefined;
  open: boolean;
  since: string | undefined;
  repos: string[];
  noGithub: boolean;
}

/** `vulcan board show`: the flows of a project, from its event log and, when `gh` or `glab` can read them, its pull requests, as one HTML file. */
export class BoardCommand {
  static async run(opts: { args: string[]; cwd: string; opener?: TBoardOpener }): Promise<number> {
    const args = BoardCommand.parse({ args: opts.args });

    if (typeof args === 'string') {
      process.stderr.write(`board: ${args}\n${USAGE}\n`);

      return ExitCodes.USAGE;
    }

    const sinceOf = (): number => {
      return args.since === undefined
        ? Date.now() - FlowFoldConstants.DEFAULT_DAYS * FlowFoldConstants.DAY_MS
        : Date.parse(args.since);
    };

    const since = sinceOf();

    if (!Number.isFinite(since)) {
      process.stderr.write(
        `board: ${BoardFlags.SINCE} needs a date such as 2026-11-03 or 2026-11-03T09:00:00Z\n${USAGE}\n`,
      );

      return ExitCodes.USAGE;
    }

    const root = EventSettings.rootOf({ cwd: opts.cwd });

    if (args.serve) {
      return BoardCommand.serve({
        args,
        root,
        sinceOf,
        opener: opts.opener ?? BoardCommand.open,
      });
    }

    const data = BoardCommand.collect({ root, since, args });
    const file = resolve(root, args.out ?? BoardConstants.DEFAULT_OUT);
    const tokens = BoardCommand.tokensOf({ root });

    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, BoardPage.render({ data, tokens }));
    } catch (error) {
      process.stderr.write(`board: cannot write ${file}: ${TextValue.messageOf({ error })}\n`);

      return ExitCodes.FAILURE;
    }

    for (const source of data.sources) {
      process.stderr.write(`board: ${source}\n`);
    }

    process.stdout.write(`${file}\n`);

    if (args.open) {
      (opts.opener ?? BoardCommand.open)({ target: file, fallback: file });
    }

    return ExitCodes.OK;
  }

  /** The design tokens of the project's manifest; a manifest the board cannot read says so on stderr and the default preset is used. */
  private static tokensOf(opts: { root: string }): IThemeTokens {
    const { tokens, warning } = ThemeTokens.read({ root: opts.root });

    if (warning !== undefined) {
      process.stderr.write(`board: ${warning}\n`);
    }

    return tokens;
  }

  /** The folded data of a project: its log since `since`, and GitHub or GitLab (by `provider`) unless it is left out or cannot be read. */
  static collect(opts: {
    root: string;
    since: number;
    args: Pick<IBoardArgs, 'repos' | 'noGithub'>;
    /** The GitHub or GitLab lines to use; with none, they are read here (unless `noGithub`). */
    github?: { events: IFlowEvent[]; note: string };
    /** The git user name, when the caller already has it; otherwise it is read from git. */
    readGitUser?: () => string | undefined;
  }): IBoardData {
    // An older `F-n` is shown as `VULZ-<key>-n`; the log itself is never rewritten.
    const key = EventSettings.keyOf({ root: opts.root });
    const read = BoardStore.lines({
      root: opts.root,
      since: opts.since,
      ...(key === undefined ? {} : { key }),
    });
    const settings = BoardSettings.read({
      root: opts.root,
      ...(opts.readGitUser === undefined ? {} : { readGitUser: opts.readGitUser }),
    });
    const github =
      opts.github ??
      (opts.args.noGithub
        ? { events: [], note: `${settings.provider.type}: left out (--no-github)` }
        : BoardCommand.readHost({
            repos: opts.args.repos,
            cwd: opts.root,
            since: opts.since,
            provider: settings.provider,
          }));
    const shown = BoardStore.shown({
      events: read.events,
      since: opts.since,
      owner: settings.owner,
      host: github.events,
      ...(key === undefined ? {} : { key }),
    });
    const { flows, decisions } = shown;

    // The tokens are keyed by the flow id as the log carries it; the page shows the same id as the flow does.
    const tokens = new Map<string, IFlowTokens>();

    const shownTokens = Object.entries(shown.tokens);

    for (const [id, found] of shownTokens) {
      tokens.set(BoardStore.canonOf({ id, key }), found);
    }

    return {
      title: settings.title,
      owner: settings.owner,
      ...(settings.logo === undefined ? {} : { logo: settings.logo }),
      key: settings.key,
      shapes: settings.shapes,
      ...(settings.roster.length === 0 ? {} : { roster: settings.roster }),
      ...(Object.keys(settings.lanes).length === 0 ? {} : { lanes: settings.lanes }),
      ...(Object.keys(settings.roles).length === 0 ? {} : { roles: settings.roles }),
      generatedAt: new Date().toISOString(),
      since: new Date(opts.since).toISOString(),
      flows: flows
        .map((flow) => {
          const found = tokens.get(flow.id);

          return found === undefined ? flow : { ...flow, tokens: found };
        })
        .sort((left, right) => {
          return (
            BoardStates.ORDER.indexOf(left.state) - BoardStates.ORDER.indexOf(right.state) ||
            left.id.localeCompare(right.id)
          );
        }),
      decisions,
      agents: shown.agents,
      ...(shown.rules.length === 0 ? {} : { rules: shown.rules }),
      sources: [
        `event log: ${read.count} line(s) in ${BoardStore.fileOf({ root: opts.root })}${read.skipped > 0 ? `, ${read.skipped} skipped` : ''}`,
        github.note,
        ...settings.notes,
      ],
    };
  }

  private static readHost(opts: {
    repos: string[];
    cwd: string;
    since: number;
    provider: IBoardProvider;
  }): { events: IFlowEvent[]; note: string } {
    return opts.provider.type === ProviderTypes.GITLAB
      ? BoardGitlab.read({ ...opts, host: opts.provider.host })
      : BoardGithub.read(opts);
  }

  /** `vulcan board serve`: the board on 127.0.0.1 that updates when the log does, until Ctrl+C. */
  private static async serve(opts: {
    args: IBoardArgs;
    root: string;
    sinceOf: () => number;
    opener: TBoardOpener;
  }): Promise<number> {
    const { args } = opts;
    const gitUser = BoardSettings.gitUserOf({ root: opts.root });
    const { provider, hostname } = BoardSettings.read({
      root: opts.root,
      readGitUser: () => {
        return gitUser;
      },
    });
    let github: { events: IFlowEvent[]; note: string } | undefined;
    let readAt = 0;

    const collect = (): IBoardData => {
      const since = opts.sinceOf();

      if (!args.noGithub && Date.now() - readAt >= BoardServe.REFRESH_MS) {
        github = BoardCommand.readHost({ repos: args.repos, cwd: opts.root, since, provider });
        readAt = Date.now();
      }

      return BoardCommand.collect({
        root: opts.root,
        since,
        args,
        ...(github === undefined ? {} : { github }),
        readGitUser: () => {
          return gitUser;
        },
      });
    };

    const port = args.port === undefined ? BoardServe.DEFAULT_PORT : Number(args.port);
    let closed: Promise<void>;
    // Listened for before the framework loads and the address is printed: an unheard SIGTERM kills the process with 143.
    // Kept until the stop is done: Ctrl+C reaches the board from the terminal and again through `vulcan board serve`. A
    // stop request closes the server without a signal: the process ends then too.
    const signal = Promise.withResolvers<void>();

    const onSignal = (): void => {
      return signal.resolve();
    };

    const unlisten = (): void => {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    };

    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    // Loaded here: `board show` never starts the server, so it does not load the framework either.
    const { BoardServer } = await import('../server/server.ts');

    try {
      const started = await BoardServer.start({
        port,
        strictPort: args.port !== undefined,
        dir: dirname(BoardStore.fileOf({ root: opts.root })),
        root: realpathSync(opts.root),
        hostname,
        collect,
        tokens: BoardCommand.tokensOf({ root: opts.root }),
        openFolder: BoardSettings.tmpOf({ root: opts.root }),
      });
      const { url, fallback, note } = started;

      closed = started.closed;

      if (note !== undefined) {
        process.stderr.write(`board: ${note}\n`);
      }

      process.stderr.write(
        `board: serving; press Ctrl+C to stop. If your browser does not open ${hostname}, use ${fallback}\n`,
      );
      process.stdout.write(`${url}\n`);

      // The program that opens the browser gets a page that only the owner can read and that holds the
      // token, never the token itself: its arguments are visible to other users of the machine.
      const target = args.open ? BoardServer.openFile() : undefined;

      if (target !== undefined) {
        opts.opener({ target, fallback: url });
      } else if (args.open) {
        process.stderr.write(`board: could not open it; open ${url} yourself\n`);
      }
    } catch (error) {
      unlisten();
      process.stderr.write(`board: cannot serve: ${TextValue.messageOf({ error })}\n`);

      return ExitCodes.FAILURE;
    }

    await Promise.race([signal.promise, closed]);
    await BoardServer.stop();
    unlisten();

    return ExitCodes.OK;
  }

  private static parse(opts: { args: string[] }): IBoardArgs | string {
    const parsed: IBoardArgs = {
      serve: false,
      port: undefined,
      out: undefined,
      open: false,
      since: undefined,
      repos: [],
      noGithub: false,
    };
    const keys: Record<string, 'out' | 'port' | 'since'> = {
      [BoardFlags.OUT]: 'out',
      [BoardFlags.PORT]: 'port',
      [BoardFlags.SINCE]: 'since',
    };

    const words = opts.args[0] === BoardServe.COMMAND ? opts.args.slice(1) : opts.args;

    parsed.serve = words !== opts.args;

    for (let index = 0; index < words.length; index++) {
      const arg = words[index];

      if (arg === BoardFlags.OPEN) {
        parsed.open = true;
        continue;
      }

      if (arg === BoardFlags.NO_GITHUB) {
        parsed.noGithub = true;
        continue;
      }

      if (arg === BoardFlags.DIR) {
        return `${BoardFlags.DIR} is gone: ${EventConstants.DIR_GONE}`;
      }

      if (!arg.startsWith('-')) {
        return `unknown argument '${arg}'`;
      }

      const value = words[index + 1];

      if (value === undefined || value.startsWith('-')) {
        return `${arg} needs a value`;
      }

      index++;

      if (arg === BoardFlags.REPO) {
        if (!BoardConstants.PROJECT_PATH.test(value)) {
          return `${BoardFlags.REPO} must look like owner/name, got '${value}'`;
        }

        parsed.repos.push(value);
        continue;
      }

      const key = keys[arg];

      if (key === undefined || parsed[key] !== undefined) {
        return `${arg} is unknown or given twice`;
      }

      parsed[key] = value;
    }

    if (parsed.serve && parsed.out !== undefined) {
      return `${BoardFlags.OUT} writes the static file; ${BoardServe.COMMAND} serves the board`;
    }

    if (!parsed.serve && parsed.port !== undefined) {
      return `${BoardFlags.PORT} belongs to ${BoardServe.COMMAND}`;
    }

    if (
      parsed.port !== undefined &&
      !(/^\d{1,5}$/.test(parsed.port) && Number(parsed.port) <= 65_535)
    ) {
      return `${BoardFlags.PORT} must be a number from 0 to 65535, got '${parsed.port}'`;
    }

    return parsed;
  }

  private static programOf(): string {
    if (process.platform === 'darwin') {
      return 'open';
    }

    return process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
  }

  private static open(opts: { target: string; fallback: string }): void {
    const hint = `board: could not open it; open ${opts.fallback} yourself\n`;

    try {
      const child = spawn(BoardCommand.programOf(), [opts.target], {
        detached: true,
        stdio: 'ignore',
      });

      child.on('error', () => {
        return process.stderr.write(hint);
      });
      child.unref();
    } catch {
      process.stderr.write(hint);
    }
  }
}
