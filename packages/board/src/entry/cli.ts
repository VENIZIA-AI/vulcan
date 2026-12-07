#!/usr/bin/env bun
import { BoardCommand } from '../commands/board.command.ts';

const result = await BoardCommand.run({ args: process.argv.slice(2), cwd: process.cwd() });
process.exit(result);
