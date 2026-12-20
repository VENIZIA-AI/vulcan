import { IgnisArtifactsVitePlugin } from '@venizia/ignis-boot/vite';
import { getError } from '@venizia/ignis-helpers/core';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { build } from 'vite';

const PACKAGE = join(import.meta.dir, '..', '..');

const ROOT = join(PACKAGE, '..', '..');

const UI = join(PACKAGE, 'src', 'ui');

const OWN_FILES = ['packages/board/src/page/build.ts', 'packages/board/tsconfig.json'];

/** Builds the board page with Vite into one self-contained HTML file, the data marker left for `BoardPage.render`. */
export class BoardPageBuild {
  /** What Vite wrote, in memory; a failed build says why. */
  private static async outputsOf(opts: { entry?: string }) {
    // Vite and its React plugin keep a NODE_ENV they find, and `bun test` sets it to test: the page is built for production.
    const env = process.env.NODE_ENV;

    process.env.NODE_ENV = 'production';

    try {
      const result = await build({
        configFile: false,
        root: UI,
        base: './',
        logLevel: 'silent',
        mode: 'production',
        plugins: [IgnisArtifactsVitePlugin.create({ root: UI }), react()],
        build: {
          write: false,
          cssCodeSplit: false,
          modulePreload: false,
          assetsInlineLimit: Number.MAX_SAFE_INTEGER,
          rolldownOptions: {
            input: join(UI, opts.entry ?? 'index.html'),
            output: { codeSplitting: false, strictExecutionOrder: true },
          },
        },
      });

      return (Array.isArray(result) ? result : [result]).flatMap((one) => {
        return 'output' in one ? one.output : [];
      });
    } catch (error) {
      throw getError({ message: `the board UI did not build:\n${String(error)}` });
    } finally {
      if (env === undefined) {
        Reflect.deleteProperty(process.env, 'NODE_ENV');
      } else {
        process.env.NODE_ENV = env;
      }
    }
  }

  /**
   * The page as Vite writes it, kept in memory: the HTML, its one script, its one style sheet, and the files the bundle
   * was made from, relative to the repository. `entry` replaces the page's HTML entry, relative to the UI folder.
   */
  static async bundle(opts: { entry?: string } = {}): Promise<{
    html: string;
    script: string;
    style: string;
    inputs: string[];
  }> {
    const outputs = await BoardPageBuild.outputsOf(opts);
    const chunks = outputs.filter((one) => {
      return one.type === 'chunk';
    });
    const assets = outputs.filter((one) => {
      return one.type === 'asset';
    });
    const html = assets.find((one) => {
      return one.fileName.endsWith('.html');
    });
    const styles = assets.filter((one) => {
      return one.fileName.endsWith('.css');
    });

    if (chunks.length !== 1 || styles.length > 1 || html === undefined) {
      throw getError({
        message: `the board UI did not build into one page: ${outputs
          .map((one) => {
            return one.fileName;
          })
          .join(', ')}`,
      });
    }

    // A module id is absolute and may carry a query or name a virtual module; the fingerprint keeps the files only.
    const inputs = chunks[0].moduleIds
      .map((id) => {
        return IgnisArtifactsVitePlugin.filePathOf({ id });
      })
      .filter((file) => {
        return file.startsWith(ROOT);
      })
      .map((file) => {
        return relative(ROOT, file);
      });

    return {
      html: String(html.source),
      script: chunks[0].code,
      style: styles.length === 0 ? '' : String(styles[0].source),
      inputs: [...new Set(inputs)],
    };
  }

  /**
   * A fingerprint of what the page is built from: every file the bundle read, the HTML entry, this script and the
   * compiler settings. The shipped page carries it, so a change to the source that was not followed by `make board-ui`
   * is found on any machine, even one whose bundler writes the bytes differently.
   */
  static hashOf(opts: { inputs: string[] }): string {
    const hash = createHash('sha256');
    const files = new Set([...opts.inputs, 'packages/board/src/ui/index.html', ...OWN_FILES]);

    const sortedFiles = [...files].sort();

    for (const file of sortedFiles) {
      hash.update(`${file}\n${readFileSync(join(ROOT, file), 'utf8')}\n`);
    }

    return hash.digest('hex');
  }

  /** The page: Vite's HTML with its script and style inline. `</script`, `</style` (in any case) and `<!--` are escaped so neither can end its own tag. */
  static async build(opts: { entry?: string } = {}): Promise<string> {
    const bundled = await BoardPageBuild.bundle(opts);
    const script = bundled.script
      .replaceAll(/<\/(script)/gi, '<\\/$1')
      .replaceAll('<!--', '\\x3C!--');
    const style = bundled.style.replaceAll(/<\/(style)/gi, '<\\/$1');
    const shell = bundled.html
      .replace(/<script type="module" crossorigin src="[^"]+"><\/script>/, '')
      .replace(/<link rel="stylesheet" crossorigin href="[^"]+">/, '<style></style>');

    if (/<(?:script|link)[^>]+(?:src|href)="/.test(shell)) {
      throw getError({
        message: 'the board UI did not build into one page: a script or style is still linked',
      });
    }

    return shell
      .replace('<style></style>', () => {
        return `<style>${style}</style>`;
      })
      .replace('</body>', () => {
        return `<script type="module">${script}</script>\n    <!-- built from ${BoardPageBuild.hashOf({ inputs: bundled.inputs })}; run make board-ui after a change to packages/board/src/ui -->\n  </body>`;
      });
  }
}

if (import.meta.main) {
  const out = process.argv[2] ?? join(PACKAGE, 'board.html');
  const html = await BoardPageBuild.build();

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  process.stdout.write(`${out}: ${Buffer.byteLength(html)} bytes\n`);
}
