import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { mangaCachedPages as pages, mangaChapters, mangaSeries } from '../../db/schema';

@Injectable()
export class MangaCacheRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  private key(chapterId: number, pageIndex: number) {
    return and(eq(pages.chapterId, chapterId), eq(pages.pageIndex, pageIndex));
  }

  find(chapterId: number, pageIndex: number) {
    return this.db.query.mangaCachedPages.findFirst({ where: this.key(chapterId, pageIndex) });
  }

  async touch(chapterId: number, pageIndex: number) {
    await this.db.update(pages).set({ accessedAt: new Date() }).where(this.key(chapterId, pageIndex));
  }

  async put(row: typeof pages.$inferInsert) {
    await this.db
      .insert(pages)
      .values(row)
      .onConflictDoUpdate({ target: [pages.chapterId, pages.pageIndex], set: { ...row, accessedAt: new Date() } });
  }

  async evict(chapterId: number, pageIndex: number, etag: string) {
    const result = await this.db.delete(pages).where(and(this.key(chapterId, pageIndex), eq(pages.etag, etag)));
    return result.rowCount === 1;
  }

  // Cache eviction is server-wide. These rows never leave the maintenance process.
  async usage() {
    const [row] = await this.db.select({ bytes: sql<number>`coalesce(sum(${pages.bytes}),0)`.mapWith(Number) }).from(pages);
    return row.bytes;
  }

  oldest() {
    return this.db
      .select({
        userId: mangaSeries.userId,
        bookId: mangaSeries.bookId,
        chapterId: pages.chapterId,
        pageIndex: pages.pageIndex,
        etag: pages.etag,
        bytes: pages.bytes,
      })
      .from(pages)
      .innerJoin(mangaChapters, eq(mangaChapters.id, pages.chapterId))
      .innerJoin(mangaSeries, eq(mangaSeries.bookId, mangaChapters.bookId))
      .orderBy(pages.accessedAt)
      .limit(100);
  }
}
