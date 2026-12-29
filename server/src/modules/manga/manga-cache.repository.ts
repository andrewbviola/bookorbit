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

  async bookStats(bookId: number): Promise<{ cachedChapters: number; cachedPages: number; cachedBytes: number }> {
    const result = await this.db.execute<{ cached_chapters: number; cached_pages: number; cached_bytes: string | number }>(sql`
      with chapter_cache as (
        select
          c.id,
          c.page_count,
          count(p.page_index)::int as cached_pages,
          coalesce(sum(p.bytes), 0)::bigint as cached_bytes
        from ${mangaChapters} c
        left join ${pages} p on p.chapter_id = c.id
        where c.book_id = ${bookId}
        group by c.id, c.page_count
      )
      select
        count(*) filter (where page_count is not null and cached_pages >= page_count)::int as cached_chapters,
        coalesce(sum(cached_pages), 0)::int as cached_pages,
        coalesce(sum(cached_bytes), 0)::bigint as cached_bytes
      from chapter_cache
    `);
    const row = result.rows[0];
    return {
      cachedChapters: Number(row?.cached_chapters ?? 0),
      cachedPages: Number(row?.cached_pages ?? 0),
      cachedBytes: Number(row?.cached_bytes ?? 0),
    };
  }

  async cachedPageIndices(chapterId: number): Promise<Set<number>> {
    const rows = await this.db.select({ pageIndex: pages.pageIndex }).from(pages).where(eq(pages.chapterId, chapterId));
    return new Set(rows.map((row) => row.pageIndex));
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
