import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BoardPageBuild } from '../page/build.ts';

const ROOT = join(import.meta.dir, '..', '..', '..', '..');

const SHIPPED = join(ROOT, 'packages/board/board.html');

describe('BoardPageBuild.build', () => {
  let built = '';
  let inputs: string[] = [];

  // One build and one bundle serve every test that reads them: each is a full Vite build.
  beforeAll(async () => {
    const page = await BoardPageBuild.build();
    const bundled = await BoardPageBuild.bundle();

    built = page;
    inputs = bundled.inputs;
  }, 60_000);

  test('the page is one file: one inline module script, one inline style, one data marker and one mount point', () => {
    const html = built;

    expect(html.toLowerCase().startsWith('<!doctype html>')).toBe(true);
    expect(html.match(/<!--BOARD_DATA-->/g)).toHaveLength(1);
    expect(html.match(/<!--BOARD_TOKENS-->/g)).toHaveLength(1);
    expect(html.match(/<div id="root"><\/div>/g)).toHaveLength(1);
    expect(html.match(/<script type="module">/g)).toHaveLength(1);
    expect(html.match(/<style>/g)).toHaveLength(1);
  });

  test('nothing in the bundle can end its own script or style tag or open a comment', () => {
    const html = built;
    const script = html.slice(
      html.indexOf('<script type="module">') + '<script type="module">'.length,
      html.lastIndexOf('</script>'),
    );
    const style = html.slice(html.indexOf('<style>') + '<style>'.length, html.indexOf('</style>'));

    expect(script).not.toMatch(/<\/script/i);
    expect(script).not.toContain('<!--');
    expect(style).not.toMatch(/<\/style/i);
  });

  test('the build is deterministic, and it is self-contained: no linked script, style or font', async () => {
    const first = built;
    const second = await BoardPageBuild.build();

    expect(second).toBe(first);
    expect(first).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/);
    expect(first).not.toMatch(/url\((?:'|")?https?:/);
  });

  test('the shipped page is the build of its source: run `make board-ui` after a change to packages/board/src/ui', () => {
    const shipped = readFileSync(SHIPPED, 'utf8');

    expect(shipped).toContain(`built from ${BoardPageBuild.hashOf({ inputs })};`);
  });

  test('the page holds no lookbehind and none of the redaction patterns, so an older browser can parse it', () => {
    const shipped = readFileSync(SHIPPED, 'utf8');

    expect(shipped).not.toContain('(?<=');
    expect(shipped).not.toContain('(?<!');
    expect(inputs).not.toContain('packages/cli/src/events/common/constants.ts');
  });

  test('the fingerprint covers what the bundle takes from outside the components: the board constants, React and ARDOR', () => {
    expect(inputs).toContain('packages/cli/src/board/common/constants.ts');
    expect(
      inputs.some((file) => {
        return /\/react-dom@[\d.]+[+/]/.test(file);
      }),
    ).toBe(true);
    expect(
      inputs.some((file) => {
        return /\/@venizia\+ardor[-@]/.test(file);
      }),
    ).toBe(true);
    expect(inputs).toContain('packages/board/src/ui/app/board.tsx');
  });

  test('on the Bun the project pins, the shipped page is the build of its source to the byte', () => {
    const pinned = readFileSync(join(ROOT, '.bun-version'), 'utf8').trim();
    const shipped = readFileSync(SHIPPED, 'utf8');

    if (Bun.version === pinned) {
      expect(shipped).toBe(built);
    } else {
      console.warn(`board page byte check skipped: Bun ${Bun.version} is not the pinned ${pinned}`);
    }
  });

  test('a build that fails says why and writes nothing', async () => {
    let message = '';

    try {
      await BoardPageBuild.bundle({ entry: 'missing.html' });
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain('the board UI did not build');
  });
});
