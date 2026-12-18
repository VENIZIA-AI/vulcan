import { AtlasConstants, Corpora } from '#src/common/index';
import type { TCorpus } from '#src/common/index';
import { VersionFolders } from '#src/changelogs/version-folder';
import type { IChunk } from '#src/corpus/index';
import { RpcError, RpcErrorCodes } from '#src/protocol/common/index';
import type { IToolHandler } from '#src/protocol/common/index';
import type { IChunkIndex } from '#src/search/common/index';
import { z } from 'zod';
import { GetInputSchema, ToolInput, ToolTriggers } from './common/index.ts';

const DESCRIPTION =
  "Read one chunk's body by the id a search hit returned, or a whole document by the same id " +
  'with its `#anchor` dropped, paging a long body with a cursor.';

// Standard base64 (RFC 4648 section 4): 4-character groups, 0-2 trailing `=` padding characters.
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

// The corpus prefix every citation id starts with, reversed - mirrors chunker.ts's citationPrefixOf.
const CORPUS_BY_PREFIX: Record<string, TCorpus> = {
  wiki: Corpora.WIKI,
  changelog: Corpora.CHANGELOG,
  okf: Corpora.KNOWLEDGE,
};

const CONTINUATION_PART_PATTERN = /-part\d+$/;

// Built once at module load - a guarded tool that re-resolves its store on every call never needs
// to rebuild this.
const INPUT_JSON_SCHEMA = z.toJSONSchema(GetInputSchema);

interface IGetToolResponse {
  /** The source the document came from, when atlas serves several. */
  source?: string;
  id: string;
  title: string;
  headingPath: string;
  body: string;
  next?: string;
}

/** What `get` reads before paging - one chunk's own body, or a whole document's joined one. */
interface IGetTarget {
  source?: string;
  id: string;
  title: string;
  headingPath: string;
  body: string;
}

/**
 * The raw `document` column value a document id (no anchor) names - the changelog corpus drops
 * `.md` from its citation id (`chunker.ts`'s `citationDocumentOf`), so it is added back here.
 */
const documentPathOf = (opts: { id: string }): string | undefined => {
  const separator = opts.id.indexOf(':');

  if (separator === -1) {
    return undefined;
  }

  const corpus = CORPUS_BY_PREFIX[opts.id.slice(0, separator)];
  const path = opts.id.slice(separator + 1);

  if (!corpus || path.length === 0) {
    return undefined;
  }

  if (corpus !== Corpora.CHANGELOG) {
    return path;
  }

  // A version folder is cited by its name (`changelog:0.4.8`); its text is the folder's `log.md`.
  return VersionFolders.isName({ name: path }) ? `${path}/log.md` : `${path}.md`;
};

/**
 * Joins a document's chunks in document order, each preceded by its own heading line - the intro
 * chunk (no heading of its own) and a `-partN` continuation (already under its part's heading) are
 * used as they are, so a heading is never repeated.
 */
const wholeDocumentBodyOf = (opts: { chunks: IChunk[] }): string => {
  return opts.chunks
    .map((chunk) => {
      return chunk.anchor === '' || CONTINUATION_PART_PATTERN.test(chunk.anchor)
        ? chunk.body
        : `${chunk.title}\n\n${chunk.body}`;
    })
    .join('\n\n');
};

/** `undefined` when `id` does not name a known corpus prefix, or no chunk belongs to that document. */
const wholeDocumentOf = (opts: {
  store: IChunkIndex;
  id: string;
  source?: string;
}): IGetTarget | undefined => {
  const document = documentPathOf({ id: opts.id });

  if (!document) {
    return undefined;
  }

  const chunks = opts.store.list({ document, source: opts.source });

  if (chunks.length === 0) {
    return undefined;
  }

  const title = chunks[0].headingPath.split(' > ')[0];

  return { id: opts.id, title, headingPath: title, body: wholeDocumentBodyOf({ chunks }) };
};

/** Unicode code points, not UTF-16 units - keeps a surrogate pair (most emoji) from being split. */
const codePointsOf = (body: string): string[] => {
  return Array.from(body);
};

const encodeCursor = (opts: { offset: number }): string => {
  return Buffer.from(String(opts.offset), 'utf8').toString('base64');
};

const isWellFormedBase64 = (value: string): boolean => {
  return value.length > 0 && value.length % 4 === 0 && BASE64_PATTERN.test(value);
};

const invalidCursor = (): RpcError => {
  return new RpcError({ code: RpcErrorCodes.INVALID_PARAMS, message: 'invalid cursor' });
};

/**
 * `undefined` reads as the start of the body. Any other value must be well-formed base64 decoding
 * to a non-negative integer strictly less than `totalCodePoints` - `Buffer.from(_, 'base64')` never
 * throws on malformed input, so the format is checked before decoding, not after.
 */
const decodeCursor = (opts: { cursor?: string; totalCodePoints: number }): number => {
  if (opts.cursor === undefined) {
    return 0;
  }

  if (!isWellFormedBase64(opts.cursor)) {
    throw invalidCursor();
  }

  const offset = Number(Buffer.from(opts.cursor, 'base64').toString('utf8'));

  if (!Number.isInteger(offset) || offset < 0 || offset >= opts.totalCodePoints) {
    throw invalidCursor();
  }

  return offset;
};

export class GetTool {
  static build(opts: { store: IChunkIndex }): IToolHandler {
    return {
      definition: {
        name: 'get',
        description: `${ToolTriggers.get()} ${DESCRIPTION}`,
        inputSchema: INPUT_JSON_SCHEMA,
      },
      call: async ({ args }) => {
        const input = ToolInput.parse({ schema: GetInputSchema, args });
        const target: IGetTarget | undefined = input.id.includes('#')
          ? opts.store.get({ id: input.id, source: input.source })
          : wholeDocumentOf({ store: opts.store, id: input.id, source: input.source });

        if (!target) {
          throw new RpcError({
            code: RpcErrorCodes.INVALID_PARAMS,
            message: 'unknown id; ids come from search',
          });
        }

        const maxChars = input.maxChars ?? AtlasConstants.GET_BUDGET_CHARS;
        const codePoints = codePointsOf(target.body);
        const offset = decodeCursor({ cursor: input.cursor, totalCodePoints: codePoints.length });
        const page = codePoints.slice(offset, offset + maxChars);
        const nextOffset = offset + page.length;

        const source = target.source ?? input.source;
        const response: IGetToolResponse = {
          ...(source === undefined ? {} : { source }),
          id: target.id,
          title: target.title,
          headingPath: target.headingPath,
          body: page.join(''),
        };

        return nextOffset < codePoints.length
          ? { ...response, next: encodeCursor({ offset: nextOffset }) }
          : response;
      },
    };
  }
}
