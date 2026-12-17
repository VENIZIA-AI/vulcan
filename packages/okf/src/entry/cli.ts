#!/usr/bin/env bun
/**
 * vulcan-okf - one entry for the knowledge-bundle tooling: `gen | check [--strict] | coverage`.
 *
 * Source-derived content is either a whole generated file (reference/*) or lives inside a managed
 * region delimited by `<!-- okf:generated:<id> start -->` and `<!-- okf:generated:<id> end -->`.
 * Everything else in the bundle is hand-authored and never touched.
 */
import { check } from '../check/index.ts';
import { ConstClass } from '../common/types.ts';
import { coverage } from '../coverage-report/index.ts';
import { gen } from '../generate/index.ts';

class OkfCommands extends ConstClass {
  static readonly CHECK = 'check';
  static readonly GEN = 'gen';
  static readonly COVERAGE = 'coverage';
}

/** A project the user must fix (no config, a bad renderer module): its message, never a stack. */
const isProjectError = (opts: { error: unknown }): opts is { error: Error } => {
  return opts.error instanceof Error && opts.error.message.startsWith('okf: ');
};

const [command] = process.argv.slice(2);

if (command === undefined || !OkfCommands.isValid(command)) {
  console.error('usage: vulcan okf <check|gen|coverage>');
  process.exit(2);
}

try {
  switch (command) {
    case OkfCommands.GEN: {
      await gen();
      break;
    }

    case OkfCommands.CHECK: {
      await check({ strict: process.argv.includes('--strict') });
      break;
    }

    default: {
      await coverage();
    }
  }
} catch (error) {
  const caught = { error };

  if (!isProjectError(caught)) {
    throw error;
  }

  console.error(caught.error.message);
  process.exit(1);
}
