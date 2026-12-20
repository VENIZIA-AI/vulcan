/** The OKF v0.2 conformance layer: pure, never throws - the part of okf other tools build on. */
export * from './spec/index.ts';

export { ContentsList } from './generate/contents.ts';

/** The error and the small types every VULCAN package shares. */
export { VulcanError } from './common/error.ts';
export { BunFormatter } from './common/bun-formatter.ts';
export { LogLevels, StderrLogger } from './common/stderr-logger.ts';
export type { ILogger, TLogLevel } from './common/stderr-logger.ts';
export { ConstClass } from './common/types.ts';
export type { IUnit, TConstValue, TNullable } from './common/types.ts';
export { DurationMultipliers, DurationUnits } from './common/duration.ts';
export type { IDuration, TDurationUnit } from './common/duration.ts';
export { SizeMultipliers, SizeUnits } from './common/size.ts';
export type { ISize, TSizeUnit } from './common/size.ts';

/** The renderer API a project module builds on (`okf.renderers[].module`). */
export { defineRenderer } from './generate/define.ts';
export type {
  IRenderContext,
  IRenderedFile,
  IRenderer,
  IRenderPage,
  IRenderSource,
} from './generate/define.ts';
