#!/usr/bin/env bun
import 'reflect-metadata';
import { LoggerFactory, LogLevels } from '@venizia/ignis-helpers';
import { BoardCommand } from '../commands/board.command.ts';

// The server writes its boot lines at `info` on stdout, where the board prints only its address; warnings still go to stderr.
LoggerFactory.use({ level: LogLevels.WARN });

const result = await BoardCommand.run({ args: process.argv.slice(2), cwd: process.cwd() });
process.exit(result);
