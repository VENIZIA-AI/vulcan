/**
 * Guards VULCAN's shipped source against any one project's names (Project Contract v1, V1).
 *
 * VULCAN serves every project from the contract alone. A project's name in `src` is a project's
 * shape leaking into the tool - it has happened three times - so the gate fails on it. Tests and
 * fixtures name projects as data and are exempt.
 */
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT_NAMES = /\b(ignis|ardor|bana)\b/i;
/** The source, and everything the cli ships to every project: rules, skills, hooks, make. */
const SOURCE_GLOBS = [
  'packages/*/src/**/*.{ts,mts,html,css,md}',
  'packages/cli/base/**/*.{md,js,mjs,ts,mts,mk,json,sh}',
];
/**
 * The registry of published presets and the config and rules of the `venizia` rule pack are data that name the
 * frameworks by design (the pack is the Venizia-only pack, a stack's own); nothing else is exempt. A pack rule is a
 * rule file under `base/rules/`, and a pack guide a file under `base/references/`, that lists `venizia` in its `packs`.
 */
const EXEMPT =
  /\/(__tests__|fixtures)\/|\/packages\/atlas\/src\/tools\/common\/official-presets\.ts$|\/packages\/cli\/base\/packs\/venizia\.config\.json$/;
/** A rule or guide file the `venizia` pack holds: its frontmatter tags it. */
const VENIZIA_PACK = /^packs:\s*\[[^\]]*\bvenizia\b/m;

/** The front matter of a file: the text between its first two `---` lines, or nothing. */
const frontMatterOf = (opts: { text: string }): string => {
  const end = opts.text.indexOf('\n---\n', 4);

  return opts.text.startsWith('---\n') && end !== -1 ? opts.text.slice(0, end) : '';
};
const PACK_FILES = /\/packages\/cli\/base\/(rules|references)\//;

/**
 * `@venizia/vulcan-board` is built on the frameworks (the owner's decision of 2026-12-08), so its source may name their
 * packages in an import; any other mention there still fails.
 */
const FRAMEWORK_IMPORT = /^(import\b.*|})\s*from\s*['"]@venizia\/(ignis|ardor)[\w/-]*['"];?$/;

const readRoot = (opts: { argv: string[] }): string => {
  const index = opts.argv.indexOf('--root');

  return index === -1 ? join(import.meta.dir, '..', '..') : (opts.argv[index + 1] ?? '.');
};

const root = readRoot({ argv: process.argv });
const offences: string[] = [];

const files = SOURCE_GLOBS.flatMap((glob) => [...new Glob(glob).scanSync({ cwd: root })]);

for (const file of [...new Set(files)].sort()) {
  if (EXEMPT.test(`/${file}`) || file.includes('/node_modules/')) {
    continue;
  }

  const text = readFileSync(join(root, file), 'utf8');

  if (PACK_FILES.test(`/${file}`) && VENIZIA_PACK.test(frontMatterOf({ text }))) {
    continue;
  }

  text.split('\n').forEach((line, index) => {
    const found =
      file.startsWith('packages/board/') && FRAMEWORK_IMPORT.test(line.trim())
        ? null
        : PROJECT_NAMES.exec(line);

    if (found) {
      offences.push(`${file}:${index + 1}: names a project ("${found[0]}")`);
    }
  });
}

if (offences.length > 0) {
  console.error(
    `project-names: ${offences.length} line(s) in VULCAN's source name a project - VULCAN serves every project from the contract alone:\n` +
      offences.map((offence) => `  ${offence}`).join('\n'),
  );
  process.exit(1);
}
