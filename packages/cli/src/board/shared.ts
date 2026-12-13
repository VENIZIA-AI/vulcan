// `@venizia/vulcan/board/shared`: what the board page may import. It is bundled for the browser, so nothing here may
// load `node:` or `bun:` modules, even through another file.
export * from './common/index.ts';
export * from '../events/fold/constants.ts';
export type * from '../events/fold/types.ts';
export { EventActorNames } from '../events/common/actor-names.ts';
export { Fallback } from '../common/fallback.ts';
