/** The command lines that pass a guard while the install is missing: they are how it is repaired. One list for every wrapper. */
export const REPAIRS = [
  'bun install',
  'bun i --frozen-lockfile',
  'bun node_modules/.bin/vulcan project sync',
  'bun node_modules/.bin/vulcan project sync --app apps/web',
];

/** Lines that start like a repair and do more: they never pass. */
export const NOT_REPAIRS = [
  'bun install && git push',
  'bun node_modules/.bin/vulcan project sync; git push',
  'bun node_modules/.bin/vulcan project sync $(git push)',
  'bun node_modules/.bin/vulcan project sync | git apply',
];
