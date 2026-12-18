import { VulcanCommands } from '../common/index.ts';
import type { TCommandHandler } from '../common/index.ts';

/** Each command is loaded when it runs: `commit-check` is called by a git hook and must not load the commands that need atlas. */
export const COMMAND_LOADERS: Record<string, () => Promise<TCommandHandler>> = {
  [VulcanCommands.ADD]: () => {
    return import('./add.command.ts').then((module) => {
      return module.runAddCommand;
    });
  },
  [VulcanCommands.AGENTS]: () => {
    return import('./agents.command.ts').then((module) => {
      return module.runAgentsCommand;
    });
  },
  [VulcanCommands.BOARD]: () => {
    return import('./board.command.ts').then((module) => {
      return module.runBoardCommand;
    });
  },
  [VulcanCommands.RULES]: () => {
    return import('./rules.command.ts').then((module) => {
      return module.runRulesCommand;
    });
  },
  [VulcanCommands.RUNNERS]: () => {
    return import('./runners.command.ts').then((module) => {
      return module.runRunnersCommand;
    });
  },
  [VulcanCommands.LAYOUT]: () => {
    return import('./layout.command.ts').then((module) => {
      return module.runLayoutCommand;
    });
  },
  [VulcanCommands.CHANGELOG]: () => {
    return import('./changelog.command.ts').then((module) => {
      return module.runChangelogCommand;
    });
  },
  [VulcanCommands.MIGRATE]: () => {
    return import('./migrate.command.ts').then((module) => {
      return module.runMigrateCommand;
    });
  },
  [VulcanCommands.CLEAN]: () => {
    return import('./clean.command.ts').then((module) => {
      return module.runCleanCommand;
    });
  },
  [VulcanCommands.CONFIG]: () => {
    return import('./config.command.ts').then((module) => {
      return module.runConfigCommand;
    });
  },
  [VulcanCommands.COMMIT_CHECK]: () => {
    return import('./commit-check.command.ts').then((module) => {
      return module.runCommitCheckCommand;
    });
  },
  [VulcanCommands.DOCTOR]: () => {
    return import('./doctor.command.ts').then((module) => {
      return module.runDoctorCommand;
    });
  },
  [VulcanCommands.EVENT]: () => {
    return import('./event.command.ts').then((module) => {
      return module.runEventCommand;
    });
  },
  [VulcanCommands.HELP]: () => {
    return import('./help.command.ts').then((module) => {
      return module.runHelpCommand;
    });
  },
  [VulcanCommands.INIT]: () => {
    return import('./init.command.ts').then((module) => {
      return module.runInitCommand;
    });
  },
  [VulcanCommands.CODEMOD]: () => {
    return import('./codemod.command.ts').then((module) => {
      return module.runCodemodCommand;
    });
  },
  [VulcanCommands.PRESET]: () => {
    return import('./preset.command.ts').then((module) => {
      return module.runPresetCommand;
    });
  },
  [VulcanCommands.PROFILE]: () => {
    return import('./profile.command.ts').then((module) => {
      return module.runProfileCommand;
    });
  },
  [VulcanCommands.SYNC]: () => {
    return import('./sync.command.ts').then((module) => {
      return module.runSyncCommand;
    });
  },
  [VulcanCommands.UPGRADE]: () => {
    return import('./upgrade.command.ts').then((module) => {
      return module.runUpgradeCommand;
    });
  },
  [VulcanCommands.VERSION]: () => {
    return import('./help.command.ts').then((module) => {
      return module.runVersionCommand;
    });
  },
  [VulcanCommands.VISUALIZE]: () => {
    return import('./visualize.command.ts').then((module) => {
      return module.runVisualizeCommand;
    });
  },
  [VulcanCommands.X]: () => {
    return import('./x.command.ts').then((module) => {
      return module.runXCommand;
    });
  },
};
