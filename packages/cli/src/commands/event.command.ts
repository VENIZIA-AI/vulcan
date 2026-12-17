import type { ICommandContext } from '../common/index.ts';
import { EventCommand } from '../events/command.ts';
import { EventSubcommands } from '../events/common/index.ts';
import { ShipCommand } from '../transports/ship-command.ts';

export const runEventCommand = async (opts: ICommandContext): Promise<number> => {
  return opts.args[0] === EventSubcommands.SHIP
    ? ShipCommand.run({ ...opts, args: opts.args.slice(1) })
    : EventCommand.run(opts);
};
