import type { Database } from 'bun:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { getError } from '@venizia/ignis-helpers/core';
import { ProjectKey } from '@venizia/vulcan/ingest';
import { IngestConstants } from './constants.ts';
import type { IIngestGrant, IIngestToken } from './types.ts';

interface ITokenRow {
  id: string;
  projects: string;
  origin: string | null;
  created: string;
  revoked: string | null;
}

/**
 * The tokens of a server: random, stored as their SHA-256 and found by that hash. One token is one database copy: its first
 * request binds it to that `origin`.
 */
export class IngestTokens {
  /** A new token for these projects; the token itself is in this answer and nowhere else. */
  static add(opts: { db: Database; projects: string[] }): { id: string; token: string } {
    const { db, projects } = opts;

    if (!IngestTokens.areProjects({ projects })) {
      throw getError({
        message: 'a token takes one project key or more, each once: 2 to 8 of A-Z and 0-9',
      });
    }

    const id = randomBytes(IngestConstants.TOKEN_ID_BYTES).toString('hex');
    const token = randomBytes(IngestConstants.TOKEN_BYTES).toString('base64url');

    db.query('INSERT INTO ingest_token (id, hash, projects, created) VALUES (?, ?, ?, ?)').run(
      id,
      IngestTokens.hashOf({ token }),
      JSON.stringify(projects),
      new Date().toISOString(),
    );

    return { id, token };
  }

  /** Whether a token can be made for these: one project key or more, each once. */
  static areProjects(opts: { projects: string[] }): boolean {
    const { projects } = opts;

    return (
      projects.length > 0 &&
      new Set(projects).size === projects.length &&
      projects.every((key) => {
        return ProjectKey.PATTERN.test(key);
      })
    );
  }

  static list(opts: { db: Database }): IIngestToken[] {
    return opts.db
      .query<ITokenRow, []>(
        'SELECT id, projects, origin, created, revoked FROM ingest_token ORDER BY created, id',
      )
      .all()
      .map((row) => {
        return {
          ...IngestTokens.grantOf({ row }),
          created: row.created,
          ...(row.revoked === null ? {} : { revoked: row.revoked }),
        };
      });
  }

  /** `false` when there is no such token, or it is revoked already. */
  static revoke(opts: { db: Database; id: string }): boolean {
    return (
      opts.db
        .query('UPDATE ingest_token SET revoked = ? WHERE id = ? AND revoked IS NULL')
        .run(new Date().toISOString(), opts.id).changes > 0
    );
  }

  /** What `token` may do; `undefined` for an unknown or revoked one. Asked on every batch, so a revoke counts at once. */
  static find(opts: { db: Database; token: string }): IIngestGrant | undefined {
    const row = opts.db
      .query<ITokenRow, [string]>(
        'SELECT id, projects, origin, created, revoked FROM ingest_token WHERE hash = ? AND revoked IS NULL',
      )
      .get(IngestTokens.hashOf(opts));

    return row === null ? undefined : IngestTokens.grantOf({ row });
  }

  /** What the token `id` may do now; `undefined` once it is revoked. */
  static findById(opts: { db: Database; id: string }): IIngestGrant | undefined {
    const row = opts.db
      .query<ITokenRow, [string]>(
        'SELECT id, projects, origin, created, revoked FROM ingest_token WHERE id = ? AND revoked IS NULL',
      )
      .get(opts.id);

    return row === null ? undefined : IngestTokens.grantOf({ row });
  }

  /** Whether `origin` is the copy of this token, binding it when it has none yet: the one write a token makes. */
  static isOf(opts: { db: Database; grant: IIngestGrant; origin: string }): boolean {
    const { db, grant, origin } = opts;

    return grant.origin === undefined
      ? IngestTokens.bind({ db, id: grant.id, origin })
      : grant.origin === origin;
  }

  /**
   * Binds an unbound token to `origin`; `true` when it is bound to that one. It takes the write lock even when nothing changes, so a
   * caller asks only when `find` gave no `origin`, and compares that one otherwise.
   */
  static bind(opts: { db: Database; id: string; origin: string }): boolean {
    return (
      opts.db
        .query(
          'UPDATE ingest_token SET origin = ?1 WHERE id = ?2 AND revoked IS NULL AND (origin IS NULL OR origin = ?1)',
        )
        .run(opts.origin, opts.id).changes > 0
    );
  }

  private static grantOf(opts: { row: ITokenRow }): IIngestGrant {
    const { row } = opts;
    const projects: unknown = JSON.parse(row.projects);

    return {
      id: row.id,
      projects: Array.isArray(projects) ? projects.map(String) : [],
      ...(row.origin === null ? {} : { origin: row.origin }),
    };
  }

  private static hashOf(opts: { token: string }): string {
    return createHash('sha256').update(opts.token).digest('hex');
  }
}
