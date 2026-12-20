import { DurationUnits } from '@venizia/ignis-helpers/common';
import { ExitCodes, TextValue } from '@venizia/vulcan/board';
import type { Database } from 'bun:sqlite';
import { IngestConfig } from '../ingest/config.ts';
import { IngestConstants } from '../ingest/constants.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestTokens } from '../ingest/tokens.ts';
import { IngestUdpKey } from '../ingest/udp-key.ts';

const USAGE = `usage: vulcan board ingest serve --config <file>
       vulcan board ingest token add --projects <KEY,KEY> --config <file>
       vulcan board ingest token list --config <file>
       vulcan board ingest token revoke <id> --config <file>
       vulcan board ingest key new --config <file>
`;

/** The words after `ingest`, split into the action and the flags. */
interface IIngestArgs {
  action: string;
  config: string;
  projects?: string;
  id?: string;
}

/** `vulcan board ingest`: the commands of the one who runs an ingest server. */
export class IngestCommand {
  static async run(opts: { args: string[] }): Promise<number> {
    const args = IngestCommand.parse(opts);

    if (args === undefined) {
      process.stderr.write(USAGE);

      return ExitCodes.USAGE;
    }

    try {
      if (args.action === 'key') {
        return IngestCommand.key(args);
      }

      if (args.action !== 'serve') {
        return IngestCommand.token(args);
      }

      const result = await IngestCommand.serve(args);

      return result;
    } catch (error) {
      process.stderr.write(`ingest: ${TextValue.messageOf({ error })}\n`);

      return ExitCodes.FAILURE;
    }
  }

  private static async serve(args: IIngestArgs): Promise<number> {
    const config = IngestConfig.read({ file: args.config });
    // Heard before the framework loads: an unheard SIGTERM kills the process with 143.
    let isAskedToStop = false;

    const early = (): void => {
      isAskedToStop = true;
    };

    process.on('SIGINT', early);
    process.on('SIGTERM', early);

    // Loaded here: a token command does not load the framework.
    const { IngestServer } = await import('../ingest/server.ts');
    const started = await IngestServer.start({
      config,
      prepare: (app) => {
        // The framework stops the application on a signal, and ends the process when that takes too long.
        app.installShutdownSignals({
          timeout: { value: IngestConstants.FORCED_EXIT_MS, unit: DurationUnits.MILLISECOND },
        });
        process.off('SIGINT', early);
        process.off('SIGTERM', early);

        if (isAskedToStop) {
          app.stop().catch((error: unknown) => {
            process.stderr.write(`ingest: ${TextValue.messageOf({ error })}\n`);
          });
        }
      },
    });

    if (started === undefined) {
      return ExitCodes.OK;
    }

    process.stdout.write(
      `${[started.url, started.tcp, started.udp]
        .filter((url) => {
          return url !== undefined;
        })
        .join('\n')}\n`,
    );
    await started.closed;

    return ExitCodes.OK;
  }

  /** Makes the key at `udp.key` and prints the public half. */
  private static key(args: IIngestArgs): number {
    const { udp } = IngestConfig.read({ file: args.config });

    if (udp === undefined) {
      process.stderr.write('ingest: the config has no udp section to name the key file\n');

      return ExitCodes.FAILURE;
    }

    process.stdout.write(`${IngestUdpKey.make({ file: udp.key })}\n`);
    process.stderr.write('ingest: this is the serverKey of the udp entry of a client\n');

    return ExitCodes.OK;
  }

  private static token(args: IIngestArgs): number {
    const store = IngestDatabase.open({ folder: IngestConfig.read({ file: args.config }).data });

    try {
      return IngestCommand.act({ db: store.database(), args });
    } finally {
      store.close();
    }
  }

  private static act(opts: { db: Database; args: IIngestArgs }): number {
    const { db, args } = opts;

    if (args.action === 'add') {
      const projects = (args.projects ?? '').split(',');
      const { id, token } = IngestTokens.add({ db, projects });

      process.stdout.write(`${id} ${token}\n`);
      process.stderr.write('ingest: the token is shown this once; the server keeps its hash\n');

      return ExitCodes.OK;
    }

    if (args.action === 'list') {
      const tokens = IngestTokens.list({ db });

      for (const token of tokens) {
        const bound = token.origin === undefined ? 'unbound' : `bound to ${token.origin}`;
        const revoked = token.revoked === undefined ? '' : `, revoked ${token.revoked}`;

        process.stdout.write(
          `${token.id} ${token.projects.join(',')} made ${token.created}, ${bound}${revoked}\n`,
        );
      }

      return ExitCodes.OK;
    }

    if (!IngestTokens.revoke({ db, id: args.id ?? '' })) {
      process.stderr.write(`ingest: no token ${args.id} that is not revoked already\n`);

      return ExitCodes.FAILURE;
    }

    return ExitCodes.OK;
  }

  /** `undefined` for anything the usage does not show. */
  private static parse(opts: { args: string[] }): IIngestArgs | undefined {
    const words: string[] = [];
    const flags = new Map<string, string>();

    for (let index = 0; index < opts.args.length; index++) {
      const word = opts.args[index];

      if (!word.startsWith('-')) {
        words.push(word);
        continue;
      }

      const value = opts.args[index + 1];

      if (!['--config', '--projects'].includes(word) || value === undefined || flags.has(word)) {
        return undefined;
      }

      flags.set(word, value);
      index++;
    }

    const config = flags.get('--config');
    const projects = flags.get('--projects');
    const [first, second, third, ...rest] = words;
    const action = first === 'token' ? second : first;
    const shapes: Record<string, boolean> = {
      serve: words.length === 1 && projects === undefined,
      key: words.length === 2 && second === 'new' && projects === undefined,
      add: first === 'token' && words.length === 2 && projects !== undefined,
      list: first === 'token' && words.length === 2 && projects === undefined,
      revoke:
        first === 'token' && third !== undefined && rest.length === 0 && projects === undefined,
    };

    if (
      config === undefined ||
      action === undefined ||
      shapes[action] !== true ||
      (projects !== undefined && !IngestTokens.areProjects({ projects: projects.split(',') }))
    ) {
      return undefined;
    }

    return {
      action,
      config,
      ...(projects === undefined ? {} : { projects }),
      ...(third === undefined ? {} : { id: third }),
    };
  }
}
