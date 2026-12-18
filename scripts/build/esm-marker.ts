import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Writes the package.json at the root of the emitted folder (`bun esm-marker.ts <folder>`, run in the package): `type`
 * module, the `#src/*` imports the emitted files resolve against, and the package's `sideEffects`, re-rooted to the folder,
 * because a bundler reads this file, not the package's own, as the nearest package.json of a dist file.
 */
const [folder] = process.argv.slice(2);

if (folder === undefined) {
  throw new Error('[esm-marker] Name the folder the build emitted into: bun esm-marker.ts dist/esm');
}

const pack: { sideEffects?: boolean | string[] } = JSON.parse(readFileSync('package.json', 'utf8'));
const { sideEffects } = pack;
const prefix = `./${folder.replace(/^\.\//, '')}/`;
const marker = {
  type: 'module',
  ...(sideEffects === undefined
    ? {}
    : {
        sideEffects: Array.isArray(sideEffects)
          ? sideEffects.map((pattern) => {
              return pattern.startsWith(prefix) ? `./${pattern.slice(prefix.length)}` : pattern;
            })
          : sideEffects,
      }),
  imports: { '#src/*': './*.js' },
};

mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, 'package.json'), `${JSON.stringify(marker, null, 2)}\n`);
