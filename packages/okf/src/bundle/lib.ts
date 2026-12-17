/**
 * lib.ts - shared loader/parser for the OKF knowledge bundle.
 * Used by the generator, the checks and the coverage report.
 */
import { readFileSync } from 'node:fs';
import { posix, relative } from 'node:path';
import { VulcanError } from '../common/error.ts';

import { OkfProject } from '../project/index.ts';
import { ReservedFiles } from '../spec/common/index.ts';
import { OkfFrontmatter } from '../spec/frontmatter.ts';
import { SourceScanner } from '../source/index.ts';
import { TextValue } from '../common/text.ts';

export type TConcept = {
  id: string; // bundle-relative, leading slash, no extension - e.g. "/packages/core-server"
  file: string; // absolute path
  type: string;
  title: string;
  description: string;
  resource: string; // frontmatter `resource:` - the source path/URL this concept covers
  tags: string[];
  body: string; // markdown after frontmatter
  raw: string; // untouched file content, frontmatter included
  links: string[]; // ids this concept links to
  reserved: boolean; // index.md / log.md
};

// ---

const MARKDOWN_LINK = /\]\(([^)\s]+)\)/g;

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** A link target as a concept id: bundle-absolute or relative to `fromId` (OKF v0.2 §6.1), anchor dropped. */
const resolveLinkTarget = (opts: { target: string; fromId: string }): string | undefined => {
  const path = opts.target.split('#')[0];

  if (URL_SCHEME.test(opts.target) || !path.endsWith('.md')) {
    return undefined;
  }

  const id = path.replace(/\.md$/, '');

  return id.startsWith('/')
    ? posix.normalize(id)
    : posix.normalize(posix.join(posix.dirname(opts.fromId), id));
};

export class MarkdownText {
  /**
   * Strip fenced and inline code before scanning for links.
   *
   * A markdown link inside a code fence is an example, not a real edge: leaving it in
   * made `check` report broken links for illustrative snippets.
   * Fences are replaced (not deleted) so nothing outside them shifts.
   */
  static stripCode(opts: { text: string }): string {
    return opts.text
      .replace(/```[\s\S]*?```/g, (block) => {
        return block.replace(/[^\n]/g, ' ');
      })
      .replace(/~~~[\s\S]*?~~~/g, (block) => {
        return block.replace(/[^\n]/g, ' ');
      })
      .replace(/`[^`\n]*`/g, (span) => {
        return ' '.repeat(span.length);
      });
  }

  static extractLinks(opts: { text: string; id: string }): string[] {
    const prose = MarkdownText.stripCode({ text: opts.text });
    const targets = [...prose.matchAll(MARKDOWN_LINK)]
      .map((match) => {
        return resolveLinkTarget({ target: match[1], fromId: opts.id });
      })
      .filter((target): target is string => {
        return target !== undefined;
      });

    return [...new Set(targets)];
  }
}

const asTags = (opts: { value: unknown }): string[] => {
  const { value } = opts;

  if (Array.isArray(value)) {
    return value
      .map((tag) => {
        return String(tag).trim();
      })
      .filter(Boolean);
  }

  if (typeof value === 'string') {
    return value
      .split(',')
      .map((tag) => {
        return tag.trim();
      })
      .filter(Boolean);
  }

  return [];
};

export class ConceptLoader {
  /** Split OKF frontmatter from the body. Throws on unparseable YAML; `spec/` reports it as an issue instead. */
  static parseFrontmatter(opts: { text: string; file: string }): {
    data: Record<string, unknown>;
    body: string;
  } {
    const { yaml, body } = OkfFrontmatter.split({ text: opts.text });

    if (yaml === undefined) {
      return { data: {}, body };
    }

    const parsed = OkfFrontmatter.parseMapping({ yaml });

    if (!parsed.ok) {
      throw VulcanError.of({
        message: `invalid YAML frontmatter in ${opts.file} - ${parsed.reason}`,
      });
    }

    return { data: parsed.data, body };
  }

  static load(): TConcept[] {
    const { bundle } = OkfProject.read();

    return SourceScanner.walkFiles({ dir: bundle })
      .filter((file) => {
        return file.endsWith('.md');
      })
      .map((file) => {
        const raw = readFileSync(file, 'utf8');
        const base = file.split('/').pop() ?? '';
        const reserved = ReservedFiles.isValid(base);

        const { data, body } = ConceptLoader.parseFrontmatter({ text: raw, file });
        const id = '/' + relative(bundle, file).replace(/\.md$/, '');

        return {
          id,
          file,
          type: TextValue.stringOr({ value: data.type, fallback: reserved ? '' : 'Unknown' }),
          title: TextValue.stringOr({ value: data.title, fallback: base.replace(/\.md$/, '') }),
          description: TextValue.stringOr({ value: data.description, fallback: '' }),
          resource: TextValue.stringOr({ value: data.resource, fallback: '' }),
          tags: asTags({ value: data.tags }),
          body: body.trim(),
          raw,
          links: MarkdownText.extractLinks({ text: raw, id }),
          reserved,
        };
      });
  }
}
