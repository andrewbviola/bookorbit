import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { AccessLevel } from '@bookorbit/types';

import { DB } from '../../db/db.module';
import * as schema from '../../db/schema';
import { libraries, userLibraryAccess } from '../../db/schema';

/**
 * A private manga library is visible by ownership alone. Neither a grant nor a
 * superuser key may widen that audience, and only the manga service can edit it.
 */
@Injectable()
export class LibraryScopeRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async findAllIds(userId: number, editableOnly = false, ids?: readonly number[]): Promise<number[]> {
    if (ids?.length === 0) return [];
    const rows = await this.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(
        and(
          or(isNull(libraries.mangaOwnerId), editableOnly ? undefined : eq(libraries.mangaOwnerId, userId)),
          ids ? inArray(libraries.id, [...ids]) : undefined,
        ),
      )
      .orderBy(libraries.displayOrder, libraries.name);
    return rows.map(({ id }) => id);
  }

  async findPersonalOwner(libraryId: number): Promise<number | null> {
    const row = await this.db.query.libraries.findFirst({ columns: { mangaOwnerId: true }, where: eq(libraries.id, libraryId) });
    return row?.mangaOwnerId ?? null;
  }

  async findPersonalIds(userId: number): Promise<number[]> {
    const rows = await this.db.select({ id: libraries.id }).from(libraries).where(eq(libraries.mangaOwnerId, userId));
    return rows.map(({ id }) => id);
  }

  async findHideFromRecentsIds(libraryIds: readonly number[]): Promise<number[]> {
    if (libraryIds.length === 0) return [];
    const rows = await this.db
      .select({ id: libraries.id })
      .from(libraries)
      .where(and(inArray(libraries.id, [...libraryIds]), eq(libraries.hideFromRecents, true)));
    return rows.map(({ id }) => id);
  }

  findGrantedLevels(userId: number, accessLevels?: readonly AccessLevel[], libraryId?: number): Promise<{ id: number; accessLevel: AccessLevel }[]> {
    return this.db
      .select({
        id: libraries.id,
        accessLevel: sql<AccessLevel>`case when ${libraries.mangaOwnerId} is not null then 'viewer' else ${userLibraryAccess.accessLevel} end`,
      })
      .from(libraries)
      .leftJoin(userLibraryAccess, and(eq(userLibraryAccess.libraryId, libraries.id), eq(userLibraryAccess.userId, userId)))
      .where(
        and(
          libraryId === undefined ? undefined : eq(libraries.id, libraryId),
          or(
            and(
              isNull(libraries.mangaOwnerId),
              accessLevels ? inArray(userLibraryAccess.accessLevel, [...accessLevels]) : isNotNull(userLibraryAccess.userId),
            ),
            !accessLevels || accessLevels.includes('viewer') ? eq(libraries.mangaOwnerId, userId) : undefined,
          ),
        ),
      )
      .orderBy(libraries.displayOrder, libraries.name);
  }

  async findIsSuperuser(userId: number): Promise<boolean> {
    const row = await this.db.query.users.findFirst({ columns: { isSuperuser: true }, where: eq(schema.users.id, userId) });
    return row?.isSuperuser === true;
  }

  async findGrantedLevel(userId: number, libraryId: number): Promise<AccessLevel | null> {
    const [row] = await this.findGrantedLevels(userId, undefined, libraryId);
    return row?.accessLevel ?? null;
  }
}
