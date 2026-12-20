import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { ProjectLayout, TextValue } from '../common/index.ts';
import { LocalScan } from '../local/index.ts';
import { VisualizeLimits } from './constants.ts';
import { PageGate } from './gate.ts';
import { PageShell } from './page.ts';
import { PlainWriting } from './plain.ts';
import { VisualizeSpecSchema } from './schema.ts';
import { PageTerms } from './sources.ts';
import { ProjectTheme } from './theme.ts';
import type { IThemeInput } from './theme.ts';
import { SpecValidation } from './validate.ts';

/** What the page takes from the project it is made in: the owner's language and the project's colour. */
export interface IRenderContext {
  /** The page's language: the owner's profile language, else English. A spec cannot choose it. */
  language?: string;
  /** The project's `theme` from the manifest. */
  project?: IThemeInput;
}

interface IRendered {
  html: string;
  bytes: number;
  /** What was checked and passed, for the report: nothing is silent. */
  checks: string[];
  warnings: string[];
}

type TRenderResult = { ok: true; page: IRendered } | { ok: false; problems: string[] };

/** The checks the renderer runs on its own; a browser check is the caller's. */
const CHECKS = [
  'spec shape and limits',
  'ids unique, every edge and step points at a box, one box per cell',
  'every text escaped, links https only',
  "no network, no font, no image, a policy that allows only the page's own style and script",
];

/** Validates a JSON spec and renders it as one static HTML page; used by `vulcan page new`. */
export class SpecPage {
  /** Spec text to a page: parse, validate, cross-check, render, size gate. Nothing is written here. */
  static renderText(opts: { text: string; context?: IRenderContext }): TRenderResult {
    let payload: unknown;

    try {
      payload = JSON.parse(opts.text);
    } catch (error) {
      return {
        ok: false,
        problems: [`the spec is not valid JSON: ${TextValue.messageOf({ error })}`],
      };
    }

    const parsed = VisualizeSpecSchema.safeParse(payload);

    if (!parsed.success) {
      return {
        ok: false,
        problems: parsed.error.issues.map((issue) => {
          return `${issue.path.join('.') || 'spec'}: ${issue.message}`;
        }),
      };
    }

    const problems = SpecValidation.check({ spec: parsed.data });

    if (problems.length > 0) {
      return { ok: false, problems };
    }

    const { accent, accentDark, accentText } = parsed.data;
    const themed = ProjectTheme.resolve({
      spec:
        accent === undefined
          ? undefined
          : {
              accent,
              ...(accentDark === undefined ? {} : { accentDark }),
              ...(accentText === undefined ? {} : { accentText }),
            },
      project: opts.context?.project,
    });

    if (!themed.ok) {
      return {
        ok: false,
        problems: themed.problems.map((problem) => {
          return `colour: ${problem}`;
        }),
      };
    }

    const language = opts.context?.language ?? 'en';
    const html = PageShell.render({ spec: parsed.data, language, theme: themed.theme });
    const bytes = Buffer.byteLength(html, 'utf8');
    const gate = PageGate.problems({ html });

    if (gate.length > 0) {
      return {
        ok: false,
        problems: gate.map((problem) => {
          return `output gate: ${problem}`;
        }),
      };
    }

    if (bytes > VisualizeLimits.FAIL_BYTES) {
      return {
        ok: false,
        problems: [
          `the page is ${Math.round(bytes / 1024)} KB; the limit is ${VisualizeLimits.FAIL_BYTES / 1024} KB - a handoff that does not fit is two pages, not one dense page`,
        ],
      };
    }

    return {
      ok: true,
      page: {
        html,
        bytes,
        checks: [
          ...CHECKS,
          PageGate.CHECK,
          `colour from the ${themed.theme.source === 'spec' ? "spec's accent" : themed.theme.source === 'project' ? "project's theme" : 'default preset'}: every text, mark and fill pair checked`,
          ...themed.theme.notes,
          `size ${(bytes / 1024).toFixed(1)} KB, within ${VisualizeLimits.FAIL_BYTES / 1024} KB`,
        ],
        warnings: [
          ...themed.theme.warnings,
          ...PageTerms.warnings({ html, terms: parsed.data.terms }),
          ...PlainWriting.warnings({ spec: parsed.data }),
          ...(bytes > VisualizeLimits.WARN_BYTES
            ? [
                `the page is ${Math.round(bytes / 1024)} KB, past the ${VisualizeLimits.WARN_BYTES / 1024} KB a page should stay under: consider two pages`,
              ]
            : []),
        ],
      },
    };
  }

  /** The spec's JSON Schema, for an agent that wants to check a spec before it runs the renderer. */
  static specSchemaText(): string {
    return `${JSON.stringify(z.toJSONSchema(VisualizeSpecSchema, { io: 'input' }), null, 2)}\n`;
  }

  /** A page name as a file name: lowercase letters, digits and dashes. */
  static pageNameOf(opts: { name: string }): string | undefined {
    const base = basename(opts.name).replace(/\.[^.]*$/, '');
    const cleaned = base
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .slice(0, 64)
      .replace(/^-+|-+$/g, '');

    return cleaned === '' ? undefined : cleaned;
  }

  /**
   * Writes the page to `.agents/local/prototypes/<name>.html` of the project: beside its place and moved in
   * last, so a failed render never replaces the last good page. Only a trusted `.agents/local/` is used.
   */
  static write(opts: {
    root: string;
    name: string;
    html: string;
  }): { ok: true; path: string } | { ok: false; error: string } {
    const local = LocalScan.localRootOf({ root: opts.root });

    if (local === undefined) {
      return {
        ok: false,
        error: `no .agents/local/ in ${opts.root} (or it is a symlink, or resolves outside the project) - run vulcan project sync first`,
      };
    }

    const directory = join(local, VisualizeLimits.OUTPUT_DIRECTORY);

    const refusal = (error: string) => {
      return { ok: false as const, error };
    };

    const place = `${ProjectLayout.LOCAL_DIRECTORY}/${VisualizeLimits.OUTPUT_DIRECTORY}`;

    try {
      const kind = lstatSync(directory, { throwIfNoEntry: false });

      if (kind?.isSymbolicLink()) {
        return refusal(`${place} is a symlink - refusing to write through it`);
      }

      if (kind === undefined) {
        mkdirSync(directory, { recursive: true });
      } else if (!kind.isDirectory()) {
        return refusal(`${place} is not a folder`);
      }

      const path = join(directory, `${opts.name}.html`);
      const partial = `${path}.${randomBytes(6).toString('hex')}.partial`;

      try {
        writeFileSync(partial, opts.html, { flag: 'wx' });
        renameSync(partial, path);
      } finally {
        rmSync(partial, { force: true });
      }

      return { ok: true, path };
    } catch (error) {
      return refusal(`could not write the page: ${TextValue.messageOf({ error })}`);
    }
  }
}
