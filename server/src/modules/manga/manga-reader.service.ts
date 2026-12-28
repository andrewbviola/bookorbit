import type { ComicPageCountResponse, MangaBook, MangaReaderChapter } from '@bookorbit/types';
import { BadGatewayException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { ConcurrencyLimiter } from '../../common/utils/concurrency-limiter';
import type { MangaChapterRow } from '../../db/schema';
import { assertMangaAccess } from './manga-access';
import { MangaCacheService } from './manga-cache.service';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaLibraryRepository } from './manga-library.repository';
import { mangaOperation } from './manga-operation';
import { MangaRepositoriesService } from './manga-repositories.service';
import { SuwayomiClient, type SuwayomiTarget } from './suwayomi.client';

@Injectable()
export class MangaReaderService {
  private readonly logger = new Logger(MangaReaderService.name);
  private readonly listings = new ConcurrencyLimiter(4);
  private readonly listingCache = new Map<string, { expires: number; paths: Promise<string[]> }>();
  private readonly indexing = new Map<number, Promise<number>>();

  constructor(
    private readonly library: MangaLibraryRepository,
    private readonly chapters: MangaChaptersRepository,
    private readonly repos: MangaRepositoriesService,
    private readonly client: SuwayomiClient,
    private readonly cache: MangaCacheService,
  ) {}

  async file(fileId: number, user: RequestUser) {
    assertMangaAccess(user);
    return this.library.owned(user.id, { fileId });
  }

  async info(fileId: number, user: RequestUser, chapterMode: boolean, chapterId?: number): Promise<ComicPageCountResponse> {
    const book = await this.file(fileId, user);
    if (!chapterMode && chapterId === undefined) return { pageCount: await this.flatCount(user.id, book) };
    const chapter = chapterId === undefined ? await this.chapters.resume(book, user.id) : await this.chapters.byId(book.bookId, chapterId);
    const current = await this.withLength(user.id, book, chapter);
    const { id, ordinal, name, number, scanlator, startPage } = current;
    const pageCount = current.pageCount!;
    const manga: MangaReaderChapter = {
      id,
      ordinal,
      name,
      number,
      scanlator,
      startPage,
      pageCount,
      chapterCount: book.chapterCount,
      ...(await this.chapters.neighbors(book.bookId, ordinal)),
    };
    return { pageCount, manga };
  }

  async page(fileId: number, pageIndex: number, user: RequestUser, chapterId?: number) {
    const book = await this.file(fileId, user);
    if (pageIndex < 0 || pageIndex > 2147483647) throw new NotFoundException('Page out of range');
    if (chapterId !== undefined) {
      const chapter = await this.chapters.byId(book.bookId, chapterId);
      return this.chapterPage(user.id, book, chapter, pageIndex);
    }

    // Older clients address a single CBZ by absolute page, even when they skip the count call.
    let chapter = await this.chapters.atPage(book.bookId, pageIndex);
    if (chapter.pageCount === null) {
      chapter = await this.withLength(user.id, book, chapter);
      if (pageIndex >= chapter.startPage! + chapter.pageCount!) {
        await this.flatCount(user.id, book);
        chapter = await this.chapters.atPage(book.bookId, pageIndex);
      }
    }
    return this.chapterPage(user.id, book, chapter, pageIndex - chapter.startPage!);
  }

  async chapterPage(userId: number, book: MangaBook, chapter: MangaChapterRow, pageIndex: number) {
    if (pageIndex < 0 || pageIndex >= (chapter.pageCount ?? 5000)) throw new NotFoundException('Page out of range');
    return this.cache.page(userId, book.bookId, chapter.id, pageIndex, async () => {
      const target = await this.target(book);
      const paths = await this.paths(userId, book, chapter, target);
      if (!paths[pageIndex]) throw new NotFoundException('Page out of range');
      return this.client.image(target, paths[pageIndex]);
    });
  }

  async withLength(userId: number, book: MangaBook, chapter: MangaChapterRow) {
    if (chapter.pageCount !== null) return chapter;
    await this.paths(userId, book, chapter, await this.target(book));
    return this.chapters.byId(book.bookId, chapter.id);
  }

  private async target(book: MangaBook) {
    if (!book.available || book.repositoryId === null) throw new ServiceUnavailableException('The source is unavailable and this page is not cached');
    return (await this.repos.source(book.repositoryId, book.sourceId)).target;
  }

  private paths(userId: number, book: MangaBook, chapter: MangaChapterRow, target: SuwayomiTarget) {
    // Suwayomi page paths use a mutable source order. Never persist or reuse them across refreshes.
    const key = `${chapter.id}:${book.refreshedAt}`;
    const cached = this.listingCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.paths;
    const paths = this.listings.run(async () => {
      const pages = await this.client.pages(target, chapter.remoteId);
      if (!pages.length || pages.some((path) => !path.startsWith(`/api/v1/manga/${book.mangaId}/chapter/`)))
        throw new BadGatewayException('The chapter has no valid pages');
      if (chapter.pageCount !== pages.length) await this.chapters.recordLength(userId, book, chapter.id, pages.length);
      return pages;
    });
    if (this.listingCache.size >= 64) this.listingCache.delete(this.listingCache.keys().next().value!);
    this.listingCache.set(key, { expires: Date.now() + 60_000, paths });
    void paths.catch(() => {
      if (this.listingCache.get(key)?.paths === paths) this.listingCache.delete(key);
    });
    return paths;
  }

  private async flatCount(userId: number, book: MangaBook) {
    const total = await this.chapters.total(book);
    if (total !== null) return total;
    const running = this.indexing.get(book.bookId);
    if (running) return running;
    const work = mangaOperation(
      this.logger,
      'manga.index_pages',
      `bookId=${book.bookId} userId=${userId} chapters=${book.chapterCount}`,
      async () => {
        const target = await this.target(book);
        let from = 0;
        while (from < book.chapterCount) {
          const rows = await this.chapters.batch(book.bookId, from, true);
          if (!rows.length) break;
          await mapWithConcurrency(rows, 2, async (chapter) => {
            await this.paths(userId, book, chapter, target);
          });
          from = rows[rows.length - 1].ordinal + 1;
          if (from % 250 === 0) this.logger.log(`[manga.index_pages] [end] bookId=${book.bookId} indexedThrough=${from} - chapter batch complete`);
        }
        const count = await this.chapters.total(book);
        if (count === null) throw new ServiceUnavailableException('The manga page index is incomplete. Try again.');
        return count;
      },
      (count) => `pages=${count}`,
    );
    this.indexing.set(book.bookId, work);
    try {
      return await work;
    } finally {
      this.indexing.delete(book.bookId);
    }
  }
}
