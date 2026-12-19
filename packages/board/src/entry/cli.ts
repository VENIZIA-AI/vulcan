#!/usr/bin/env bun
import { BoardCommand } from '../commands/board.command.ts';

const [first, ...rest] = process.argv.slice(2);

const run = async (): Promise<number> => {
  if (first !== 'ingest') {
    return BoardCommand.run({ args: process.argv.slice(2), cwd: process.cwd() });
  }

  const { IngestCommand } = await import('../commands/ingest.command.ts');

  return IngestCommand.run({ args: rest });
};

const result = await run();

process.exit(result);
