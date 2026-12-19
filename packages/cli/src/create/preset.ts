import { Glob } from 'bun';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { JSONValue, ProjectFileReader } from '../common/index.ts';
import { AppSides, CreateConstants, PresetPath } from './common/index.ts';
import type { ILocatedPreset, IPresetSpec, TAppSide, TPresetResult } from './common/index.ts';
import { PresetSchemaChecks } from './preset-schema-checks.ts';
import { Fallback } from '../common/fallback.ts';

const PresetSchema = z
  .object({
    presetVersion: z.number(),
    side: z.string().refine(
      (value): value is TAppSide => {
        return AppSides.isValid(value);
      },
      {
        message: `one of: ${AppSides.values().join(', ')}`,
      },
    ),
    summary: z.string(),
    devPort: z.number().int().positive(),
    dependencies: z.record(z.string(), z.string()).default({}),
    devDependencies: z.record(z.string(), z.string()).default({}),
    peers: z.record(z.string(), z.string()).default({}),
    scripts: z.record(z.string(), z.string()).default({}),
    checks: z.array(z.string()).default([]),
    urls: z.array(z.string().startsWith('/')).default([]),
    imports: z.record(z.string(), z.string()).default({}),
    files: z.string(),
    atlas: z.array(z.object({ name: z.string(), repo: z.string(), ref: z.string() })).default([]),
  })
  .superRefine((value, context) => {
    const schemaIssues = [
      ...PresetSchemaChecks.importIssues(value),
      ...PresetSchemaChecks.checkIssues(value),
    ];

    for (const issue of schemaIssues) {
      context.addIssue({ code: 'custom', ...issue });
    }
  });

const TOKEN = /\{\{(\w+)\}\}/g;

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const EXECUTABLE_BITS = 0o111;

const PERMISSION_BITS = 0o777;

/** A path a preset names must stay inside its own package, with symlinks resolved. */
const resolveInside = (opts: { root: string; from: string; path: string }): string | undefined => {
  const resolved = resolve(opts.from, opts.path);

  if (PresetPath.escapes({ root: opts.root, path: resolved })) {
    return undefined;
  }

  if (
    existsSync(resolved) &&
    PresetPath.escapes({ root: realpathSync(opts.root), path: realpathSync(resolved) })
  ) {
    return undefined;
  }

  return resolved;
};

/** Locates a preset (name, path or spec), reads its files and copies them with names filled in; used by `vulcan project init` and `vulcan package add`. */
export class Preset {
  /** Text gets its tokens replaced; anything else is copied as it is. */
  private static substituteTokens(opts: {
    content: Buffer;
    tokens: Record<string, string>;
  }): Buffer {
    const text = Preset.decodeText({ content: opts.content });

    return text === undefined
      ? opts.content
      : Buffer.from(
          text.replace(TOKEN, (match, key: string) => {
            return opts.tokens[key] ?? match;
          }),
        );
  }

  /** A file's text when it is UTF-8 without a NUL byte; undefined for anything else, which is data and is copied as it is. */
  static decodeText(opts: { content: Buffer }): string | undefined {
    if (opts.content.includes(0)) {
      return undefined;
    }

    return Fallback.of({
      read: () => {
        return UTF8.decode(opts.content);
      },
      orElse: undefined,
    });
  }

  static parseSpec(opts: { value: string; cwd: string }): IPresetSpec {
    if (opts.value.startsWith(CreateConstants.PRESET_FILE_PREFIX)) {
      const path = opts.value.slice(CreateConstants.PRESET_FILE_PREFIX.length);

      return { range: `${CreateConstants.PRESET_FILE_PREFIX}${resolve(opts.cwd, path)}` };
    }

    // The version separator is the last '@' that is not the scope's leading one.
    const at = opts.value.lastIndexOf('@');
    const [name, range] =
      at > 0 ? [opts.value.slice(0, at), opts.value.slice(at + 1)] : [opts.value, 'latest'];
    const packageName = name.startsWith('@') ? name : `${CreateConstants.PRESET_SCOPE}${name}`;

    return { packageName, range };
  }

  static locate(opts: { spec: IPresetSpec; root: string }): TPresetResult {
    const packageRoot =
      opts.spec.packageName === undefined
        ? opts.spec.range.slice(CreateConstants.PRESET_FILE_PREFIX.length)
        : join(opts.root, 'node_modules', opts.spec.packageName);
    const manifest = ProjectFileReader.loggedJSON({ file: join(packageRoot, 'package.json') });

    if (manifest === undefined) {
      return { ok: false, error: `no package at ${packageRoot} - was it installed?` };
    }

    const packageName = String(manifest.name);
    const packageVersion = String(manifest.version);
    const shown = `${packageName}@${packageVersion}`;
    const vulcan = manifest[CreateConstants.PRESET_FIELD];
    const presets = JSONValue.readProperty({ value: vulcan, key: 'presets' });
    const field = JSONValue.readProperty({ value: presets, key: 'app' });
    const libField = JSONValue.readProperty({ value: presets, key: 'lib' });
    const sharedField = JSONValue.readProperty({ value: presets, key: 'shared' });

    if (typeof field !== 'string') {
      return {
        ok: false,
        error:
          typeof libField === 'string'
            ? `${shown}: vulcan.presets.lib needs vulcan.presets.app: a lib-only package is not supported`
            : `${shown} ships no VULCAN preset (no "vulcan": { "presets": { "app" } } in its package.json)`,
      };
    }

    const presetFile = resolveInside({ root: packageRoot, from: packageRoot, path: field });

    if (presetFile === undefined) {
      return {
        ok: false,
        error: `${shown}: vulcan.presets.app ${field} points outside the package`,
      };
    }

    const raw = ProjectFileReader.loggedJSON({ file: presetFile });

    if (raw === undefined) {
      return { ok: false, error: `${shown}: ${field} is missing or not JSON` };
    }

    if (raw.presetVersion !== CreateConstants.PRESET_VERSION) {
      return {
        ok: false,
        error: `${shown} has preset version ${String(raw.presetVersion)}; this VULCAN reads version ${CreateConstants.PRESET_VERSION} - upgrade @venizia/vulcan`,
      };
    }

    const parsed = PresetSchema.safeParse(raw);

    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => {
          return `${issue.path.join('.')} ${issue.message}`;
        })
        .join('; ');

      return { ok: false, error: `${shown}: ${field}: ${issues}` };
    }

    const filesFolder = resolveInside({
      root: packageRoot,
      from: dirname(presetFile),
      path: parsed.data.files,
    });

    if (filesFolder === undefined) {
      return {
        ok: false,
        error: `${shown}: ${field}: files ${parsed.data.files} points outside the package`,
      };
    }

    const preset = { ...parsed.data, files: filesFolder };
    const libFile =
      typeof libField === 'string'
        ? resolveInside({ root: packageRoot, from: packageRoot, path: libField })
        : undefined;

    if (typeof libField === 'string' && libFile === undefined) {
      return {
        ok: false,
        error: `${shown}: vulcan.presets.lib ${libField} points outside the package`,
      };
    }

    const sharedFile =
      typeof sharedField === 'string'
        ? resolveInside({ root: packageRoot, from: packageRoot, path: sharedField })
        : undefined;

    if (typeof sharedField === 'string' && sharedFile === undefined) {
      return {
        ok: false,
        error: `${shown}: vulcan.presets.shared ${sharedField} points outside the package`,
      };
    }

    const located: ILocatedPreset = {
      preset,
      ...(libFile === undefined ? {} : { libFile }),
      ...(sharedFile === undefined ? {} : { sharedFile }),
      packageRoot,
      packageName,
      packageVersion,
    };

    return { ok: true, located };
  }

  /**
   * Every file the preset makes, as the app would get it: the dotfile names, the tokens replaced, symlinks
   * skipped. Nothing is written: `Preset.copyFiles` writes what this returns, and `preset diff` compares it.
   */
  static renderFiles(opts: {
    located: ILocatedPreset;
    tokens: Record<string, string>;
    /** The folder to render when it is not the app's: a lib preset's own. */
    files?: string;
  }): IRenderedPresetFile[] {
    const rendered: IRenderedPresetFile[] = [];
    const files = opts.files ?? opts.located.preset.files;

    const presetPaths = new Glob('**/*').scanSync({ cwd: files, dot: true });

    for (const path of presetPaths) {
      const source = join(files, path);

      // A link could point at any file on the machine; only real files belong to the preset.
      if (lstatSync(source).isSymbolicLink()) {
        continue;
      }

      const name = basename(path);

      rendered.push({
        path: CreateConstants.PRESET_DOTFILE_NAMES.includes(name)
          ? join(dirname(path), `.${name.slice(1)}`)
          : path,
        content: Preset.substituteTokens({ content: readFileSync(source), tokens: opts.tokens }),
        mode: statSync(source).mode,
      });
    }

    return rendered;
  }

  static copyFiles(opts: {
    located: ILocatedPreset;
    target: string;
    tokens: Record<string, string>;
    /** The folder to copy when it is not the app's: a lib preset's own. */
    files?: string;
  }): string[] {
    const written: string[] = [];

    const renderedFiles = Preset.renderFiles(opts);

    for (const file of renderedFiles) {
      const destination = join(opts.target, file.path);

      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.content);

      if (file.mode & EXECUTABLE_BITS) {
        chmodSync(destination, file.mode & PERMISSION_BITS);
      }

      written.push(file.path);
    }

    return written;
  }
}

/** One file a preset makes: where it lands in the app, what it holds once its tokens are replaced, its mode. */
export interface IRenderedPresetFile {
  path: string;
  content: Buffer;
  mode: number;
}
