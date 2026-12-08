import { ExitCodes, TextValue } from '@venizia/vulcan/board';
import type { Database } from 'bun:sqlite';
import { IngestConfig } from '../ingest/config.ts';
import { IngestDatabase } from '../ingest/database.ts';
import { IngestTokens } from '../ingest/tokens.ts';

const USAGE = `usage: vulcan board ingest serve --config <file>
       vulcan board ingest token add --projects <KEY,KEY> --config <file>
       vulcan board ingest token list --config <file>
       vulcan board ingest token revoke <id> --config <file>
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
    // Listened for before the framework loads: an unheard SIGTERM kills the process with 143.
    const signal = Promise.withResolvers<void>();
    const onSignal = (): void => signal.resolve();

    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    try {
      // Loaded here: a token command does not load the framework.
      const { IngestServer } = await import('../ingest/server.ts');
      const { url } = await IngestServer.start({ config });

      process.stdout.write(`${url}\n`);
      await signal.promise;
      await IngestServer.stop();

      return ExitCodes.OK;
    } finally {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    }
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
      for (const token of IngestTokens.list({ db })) {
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
      add: first === 'token' && words.length === 2 && projects !== undefined,
      list: first === 'token' && words.length === 2 && projects === undefined,
      revoke:
        first === 'token' && third !== undefined && rest.length === 0 && projects === undefined,
    };

    if (config === undefined || action === undefined || shapes[action] !== true) {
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
