import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { inArray, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PgColumn } from 'drizzle-orm/pg-core';

import { buildContentFilterClauses } from '../../../common/utils/content-filter-sql.utils';
import * as schema from '../../../db/schema';
import { books, libraries } from '../../../db/schema';
import type { EntityBookScope } from './entity-strategy.interface';

type Db = NodePgDatabase<typeof schema>;

export function buildEntityBookScopeClauses(db: Db, scope: EntityBookScope): SQL[] {
  if (scope.libraryIds.length === 0) return [sql`false`];

  return [inArray(books.libraryId, scope.libraryIds), ...(scope.contentFilters ? buildContentFilterClauses(scope.contentFilters, db) : [])];
}

/** Private manga books are read-only and invisible to everyone but their owner, so shared edits must not count, report or unlink them. */
export function bookOutsidePrivateManga(bookId: PgColumn): SQL {
  return sql`NOT EXISTS (
    SELECT 1
    FROM books private_book
    JOIN libraries private_library ON private_library.id = private_book.library_id
    WHERE private_book.id = ${bookId} AND private_library.manga_owner_id IS NOT NULL
  )`;
}

/**
 * Relations to private manga books never block a shared entity. An entity that only private manga
 * books use is reported as missing, so a guessed id cannot confirm it. Entities without books pass.
 */
export async function assertEntityRelationsWithinLibraries(
  db: Db,
  relationTableName: string,
  relationEntityIdColumn: string,
  entityIds: number[],
  libraryIds: number[],
  notFoundMessage: string,
): Promise<void> {
  if (entityIds.length === 0) return;

  const relationTable = sql.raw(relationTableName);
  const relationEntityId = sql.raw(`scoped_relation.${relationEntityIdColumn}`);
  const relationBookId = sql.raw('scoped_relation.book_id');
  const isShared = sql`${libraries.mangaOwnerId} IS NULL`;
  const isOutsideLibraries = libraryIds.length > 0 ? sql`${books.libraryId} NOT IN (${idList(libraryIds)})` : sql`true`;

  const result = await db.execute<{ isShared: boolean; isOutsideScope: boolean }>(sql`
    SELECT
      bool_or(${isShared}) AS "isShared",
      bool_or(${isShared} AND ${isOutsideLibraries}) AS "isOutsideScope"
    FROM ${relationTable} scoped_relation
    JOIN ${books} ON ${relationBookId} = ${books.id}
    JOIN ${libraries} ON ${books.libraryId} = ${libraries.id}
    WHERE ${relationEntityId} IN (${idList(entityIds)})
    GROUP BY ${relationEntityId}
  `);

  if (result.rows.some((row) => !row.isShared)) {
    throw new NotFoundException(notFoundMessage);
  }
  if (result.rows.some((row) => row.isOutsideScope)) {
    throw new ForbiddenException('Entity is used by a library you cannot edit');
  }
}

/** Entities used only by private manga libraries outside `visibleLibraryIds`. Entities without books are not included. */
export async function findPrivateOnlyEntityIds(
  db: Db,
  relationTableName: string,
  relationEntityIdColumn: string,
  entityIds: number[],
  visibleLibraryIds: number[] = [],
): Promise<number[]> {
  if (entityIds.length === 0) return [];

  const relationTable = sql.raw(relationTableName);
  const relationEntityId = sql.raw(`scoped_relation.${relationEntityIdColumn}`);
  const relationBookId = sql.raw('scoped_relation.book_id');
  const isHidden =
    visibleLibraryIds.length > 0
      ? sql`${libraries.mangaOwnerId} IS NOT NULL AND ${libraries.id} NOT IN (${idList(visibleLibraryIds)})`
      : sql`${libraries.mangaOwnerId} IS NOT NULL`;

  const result = await db.execute<{ id: number }>(sql`
    SELECT ${relationEntityId} AS id
    FROM ${relationTable} scoped_relation
    JOIN ${books} ON ${relationBookId} = ${books.id}
    JOIN ${libraries} ON ${books.libraryId} = ${libraries.id}
    WHERE ${relationEntityId} = ANY(${sql.param(entityIds)}::int[])
    GROUP BY ${relationEntityId}
    HAVING bool_and(${isHidden})
  `);
  return result.rows.map((row) => row.id);
}

function idList(ids: number[]): SQL {
  return sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
}
