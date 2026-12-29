import type { MangaBook, MangaChapterPage } from '@bookorbit/types';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, gte, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { escapeLikePattern } from '../../common/utils/accent-insensitive-search.utils';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookMetadata, mangaChapters as chapters, mangaSeries, readingProgress } from '../../db/schema';
import type { MangaPageDto } from './dto/manga.dto';

@Injectable()
export class MangaChaptersRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  async list(bookId: number, query: MangaPageDto): Promise<MangaChapterPage> {
    const pattern = query.q ? `%${escapeLikePattern(query.q)}%` : null;
    const where = and(
      eq(chapters.bookId, bookId),
      pattern ? or(ilike(chapters.name, pattern), ilike(chapters.scanlator, pattern), sql`${chapters.number}::text ilike ${pattern}`) : undefined,
    );
    const [items, [result]] = await Promise.all([
      this.db
        .select({
          id: chapters.id,
          ordinal: chapters.ordinal,
          name: chapters.name,
          number: chapters.number,
          scanlator: chapters.scanlator,
          pageCount: chapters.pageCount,
        })
        .from(chapters)
        .where(where)
        .orderBy(chapters.ordinal)
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db.select({ total: count() }).from(chapters).where(where),
    ]);
    return { items, total: result.total };
  }

  async byId(bookId: number, id: number) {
    const chapter = await this.db.query.mangaChapters.findFirst({ where: and(eq(chapters.bookId, bookId), eq(chapters.id, id)) });
    if (!chapter) throw new NotFoundException('Chapter not found in this manga');
    return chapter;
  }

  async atPage(bookId: number, pageIndex: number) {
    const chapter = await this.db.query.mangaChapters.findFirst({
      where: and(eq(chapters.bookId, bookId), lte(chapters.startPage, pageIndex)),
      orderBy: desc(chapters.startPage),
    });
    if (!chapter) throw new NotFoundException('Page not found');
    return chapter;
  }

  async resume(book: MangaBook, userId: number) {
    return (await this.savedChapter(book, userId)) ?? this.atPage(book.bookId, 0);
  }

  async savedChapter(book: MangaBook, userId: number) {
    const progress = await this.db.query.readingProgress.findFirst({
      columns: { cfi: true, pageNumber: true },
      where: and(eq(readingProgress.bookFileId, book.fileId), eq(readingProgress.userId, userId)),
    });
    if (!progress) return null;
    const saved = progress.cfi?.match(/^manga:(\d{1,10}):\d+$/);
    if (saved && Number(saved[1]) <= 2147483647) {
      const chapter = await this.db.query.mangaChapters.findFirst({
        where: and(eq(chapters.bookId, book.bookId), eq(chapters.id, Number(saved[1]))),
      });
      if (chapter) return chapter;
    }
    return progress.pageNumber ? this.atPage(book.bookId, progress.pageNumber - 1) : null;
  }

  async neighbors(bookId: number, ordinal: number) {
    const rows = await this.db
      .select({ ordinal: chapters.ordinal, id: chapters.id })
      .from(chapters)
      .where(and(eq(chapters.bookId, bookId), or(eq(chapters.ordinal, ordinal - 1), eq(chapters.ordinal, ordinal + 1))));
    return { previousChapterId: rows.find((r) => r.ordinal < ordinal)?.id ?? null, nextChapterId: rows.find((r) => r.ordinal > ordinal)?.id ?? null };
  }

  batch(bookId: number, from: number, unknownOnly = false) {
    return this.db
      .select()
      .from(chapters)
      .where(and(eq(chapters.bookId, bookId), gte(chapters.ordinal, from), unknownOnly ? isNull(chapters.pageCount) : undefined))
      .orderBy(chapters.ordinal)
      .limit(50);
  }

  async total(book: MangaBook) {
    const last = await this.db.query.mangaChapters.findFirst({
      columns: { startPage: true, pageCount: true },
      where: and(eq(chapters.bookId, book.bookId), eq(chapters.ordinal, book.chapterCount - 1)),
    });
    return last?.startPage != null && last.pageCount ? last.startPage + last.pageCount : null;
  }

  async flatStats(bookId: number): Promise<{ knownChapters: number; knownPages: number; unknownChapters: number }> {
    const [row] = await this.db
      .select({
        knownChapters: sql<number>`count(*) filter (where ${chapters.pageCount} is not null)::int`,
        knownPages: sql<number>`coalesce(sum(${chapters.pageCount}), 0)::int`,
        unknownChapters: sql<number>`count(*) filter (where ${chapters.pageCount} is null)::int`,
      })
      .from(chapters)
      .where(eq(chapters.bookId, bookId));
    return row ?? { knownChapters: 0, knownPages: 0, unknownChapters: 0 };
  }

  async recordLength(userId: number, book: MangaBook, id: number, pageCount: number) {
    return this.db.transaction(async (tx) => {
      const [series] = await tx
        .select({ chapterCount: mangaSeries.chapterCount })
        .from(mangaSeries)
        .where(and(eq(mangaSeries.bookId, book.bookId), eq(mangaSeries.userId, userId)))
        .for('update');
      if (!series) throw new ForbiddenException();
      const [current] = await tx
        .update(chapters)
        .set({ pageCount })
        .where(and(eq(chapters.bookId, book.bookId), eq(chapters.id, id)))
        .returning();
      if (!current) throw new NotFoundException('Chapter not found');
      if (current.startPage === null) return current;
      // Extend only the contiguous prefix. The next unknown chapter has a start but no end yet.
      const [gap] = await tx
        .select({ ordinal: chapters.ordinal })
        .from(chapters)
        .where(and(eq(chapters.bookId, book.bookId), gte(chapters.ordinal, current.ordinal + 1), isNull(chapters.pageCount)))
        .orderBy(chapters.ordinal)
        .limit(1);
      const end = gap?.ordinal ?? series.chapterCount - 1;
      if (end > current.ordinal) {
        await tx.execute(sql`
          with offsets as (
            select id, ${current.startPage + pageCount}::int + coalesce(sum(page_count) over (
              order by ordinal rows between unbounded preceding and 1 preceding),0)::int as page
            from ${chapters} where book_id=${book.bookId} and ordinal > ${current.ordinal} and ordinal <= ${end}
          )
          update ${chapters} c set start_page=offsets.page from offsets
          where c.id=offsets.id and c.start_page is distinct from offsets.page
        `);
      }
      if (!gap) {
        const last = await tx.query.mangaChapters.findFirst({
          columns: { startPage: true, pageCount: true },
          where: and(eq(chapters.bookId, book.bookId), eq(chapters.ordinal, end)),
        });
        if (last?.startPage != null && last.pageCount)
          await tx
            .update(bookMetadata)
            .set({ pageCount: last.startPage + last.pageCount })
            .where(eq(bookMetadata.bookId, book.bookId));
      }
      await tx.execute(sql`
        update ${readingProgress} p set page_number=c.start_page + least(c.page_count, split_part(p.cfi, ':', 3)::int)
        from ${chapters} c where p.user_id=${userId} and p.book_file_id=${book.fileId}
          and c.book_id=${book.bookId} and c.ordinal between ${current.ordinal} and ${end}
          and c.page_count is not null and p.cfi ~ '^manga:[0-9]{1,10}:[0-9]{1,5}$'
          and split_part(p.cfi, ':', 2)=c.id::text
      `);
      return current;
    });
  }
}
