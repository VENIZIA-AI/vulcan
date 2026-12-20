import { writeFileSync } from 'node:fs';
import { PublicSurface, SurfaceVerdicts } from './generator.ts';

/** `vulcan atlas surface gen|check`: writes the public surface, or says whether the committed one is fresh. */
export class SurfaceCommand {
  static async run(opts: { command?: string; outputPath?: string }): Promise<number> {
    switch (opts.command) {
      case 'gen': {
        const surface = await PublicSurface.render();

        writeFileSync(PublicSurface.OUTPUT, surface);
        console.log(`wrote ${PublicSurface.OUTPUT}`);

        return 0;
      }

      case 'check': {
        const verdict = await PublicSurface.verdict({ outputPath: opts.outputPath });

        if (verdict === SurfaceVerdicts.FRESH) {
          console.log('fresh .agents/knowledge/reference/public-surface.md');

          return 0;
        }

        if (verdict === SurfaceVerdicts.MISSING) {
          console.error(
            'not set up .agents/knowledge/reference/public-surface.md - no public surface is committed yet; ' +
              `run \`vulcan atlas surface gen\` once to adopt it, then commit the file`,
          );

          return 1;
        }

        console.error(
          'stale .agents/knowledge/reference/public-surface.md - the public surface changed; ' +
            `run \`vulcan atlas surface gen\` only if the change is intended`,
        );

        return 1;
      }

      default: {
        console.error('usage: vulcan atlas surface gen|check');

        return 2;
      }
    }
  }
}
