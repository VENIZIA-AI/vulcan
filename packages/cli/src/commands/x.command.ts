import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ExitCodes, PACKAGE_ROOT, ProjectLayout, TextValue, VulcanTools } from '../common/index.ts';
import type { ICommandContext, IToolPackage } from '../common/index.ts';
import { ConfigLoader, ProjectPackages } from '../config/index.ts';
import { ManifestConstants, ProjectManifest } from '../manifest/index.ts';

const TOOL_PACKAGES: Record<string, IToolPackage> = {
  [VulcanTools.OKF]: { packageName: '@venizia/vulcan-okf', binName: 'vulcan-okf' },
  [VulcanTools.ATLAS]: { packageName: '@venizia/vulcan-atlas', binName: 'vulcan-atlas' },
};

interface IToolManifest {
  bin?: string | Record<string, string>;
}

const listTools = (): string => {
  return VulcanTools.values().join(', ');
};

export class ToolRunner {
  /** The tool's bin inside its installed package, resolved from @venizia/vulcan; `undefined` when not installed. */
  static resolveBin(opts: { name: string }): string | undefined {
    const tool = TOOL_PACKAGES[opts.name];

    if (tool === undefined) {
      return undefined;
    }

    let manifestPath: string;

    try {
      manifestPath = Bun.resolveSync(`${tool.packageName}/package.json`, PACKAGE_ROOT);
    } catch (error) {
      process.stderr.write(
        `vulcan x: ${tool.packageName} is not resolvable - ${TextValue.messageOf({ error })}\n`,
      );

      return undefined;
    }

    const manifest: IToolManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[tool.binName];

    return bin === undefined ? undefined : join(dirname(manifestPath), bin);
  }

  /**
   * The environment a tool runs with: the project's resolved config, validated once here, when the
   * project has one. No config is fine (atlas serves sources without one); an invalid one is an error.
   */
  static async buildEnvironment(opts: {
    root: string;
    /** Reads the flat config of the earlier releases too: only `vulcan migrate` asks for it. */
    isLenient?: boolean;
  }): Promise<{ ok: true; env: Record<string, string> } | { ok: false; error: string }> {
    if (ConfigLoader.findFile({ root: opts.root }) === undefined) {
      return { ok: true, env: {} };
    }

    const loaded = await ConfigLoader.load({
      root: opts.root,
      ...(opts.isLenient === true ? { isLenient: true } : {}),
    });

    if (!loaded.ok) {
      return { ok: false, error: loaded.error };
    }

    const config = {
      ...loaded.config,
      packages: ProjectPackages.resolve({ config: loaded.config }),
    };

    return {
      ok: true,
      env: {
        [ProjectLayout.CONFIG_ENV]: JSON.stringify(config),
        [ProjectLayout.ROOT_ENV]: opts.root,
        // Atlas reads the manifest only; rendered fresh, so a run never sees a stale committed one.
        [ManifestConstants.ENV]: ProjectManifest.renderDescriptor({
          root: opts.root,
          config: loaded.config,
        }),
      },
    };
  }
}

/** Runs the tool as a child on the inherited stdio: vulcan writes nothing to stdout, so MCP stays clean. */
export const runXCommand = async (
  opts: ICommandContext & { isLenient?: boolean },
): Promise<number> => {
  const [name, ...toolArgs] = opts.args;

  if (name === undefined || !VulcanTools.isValid(name)) {
    const subject = name === undefined ? 'no tool given' : `unknown tool '${name}'`;

    process.stderr.write(`vulcan x: ${subject} - known tools: ${listTools()}\n`);

    return ExitCodes.FAILURE;
  }

  const bin = ToolRunner.resolveBin({ name });

  if (bin === undefined) {
    process.stderr.write(
      `vulcan ${name}: ${TOOL_PACKAGES[name].packageName} has no '${TOOL_PACKAGES[name].binName}' bin - run 'bun install'\n`,
    );

    return ExitCodes.FAILURE;
  }

  const environment = await ToolRunner.buildEnvironment({
    root: opts.cwd,
    ...(opts.isLenient === true ? { isLenient: true } : {}),
  });

  if (!environment.ok) {
    process.stderr.write(`vulcan ${name}: ${environment.error}\n`);

    return ExitCodes.FAILURE;
  }

  const child = Bun.spawn([process.execPath, bin, ...toolArgs], {
    cwd: opts.cwd,
    env: { ...process.env, ...environment.env },
    stdio: ['inherit', 'inherit', 'inherit'],
  });

  process.on('SIGINT', () => {
    return child.kill('SIGINT');
  });
  process.on('SIGTERM', () => {
    return child.kill('SIGTERM');
  });

  return child.exited;
};
