import type { AddMangaTitleOptions, MangaBook, MangaRefreshResult } from '@bookorbit/types';
import { BadRequestException, Injectable, Logger, ServiceUnavailableException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { mkdir, opendir, rm } from 'node:fs/promises';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import { bookOperationLockKey, FileLockService } from '../../common/services/file-lock.service';
import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { BookCoverStore } from '../book-cover-store/book-cover-store.service';
import { MetadataService } from '../metadata/metadata.service';
import { ReadingAttemptEventsService } from '../user-book-status/reading-attempt-events.service';
import { USER_DELETED, UserEventsService, type UserDeletionEvent } from '../user/user-events.service';
import type { MangaPageDto, MangaTitleParamsDto } from './dto/manga.dto';
import { assertMangaAccess } from './manga-access';
import { MangaCacheRepository } from './manga-cache.repository';
import { MangaCatalogService } from './manga-catalog.service';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaDownloadService } from './manga-download.service';
import { MangaLibraryRepository } from './manga-library.repository';
import { mangaOperation } from './manga-operation';
import { MangaStorage } from './manga-storage';

@Injectable()
export class MangaLibraryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MangaLibraryService.name);
  constructor(
    private readonly books: MangaLibraryRepository,
    private readonly chapterRepo: MangaChaptersRepository,
    private readonly cacheRepo: MangaCacheRepository,
    private readonly downloads: MangaDownloadService,
    private readonly catalog: MangaCatalogService,
    private readonly metadata: MetadataService,
    private readonly covers: BookCoverStore,
    private readonly storage: MangaStorage,
    private readonly locks: FileLockService,
    private readonly changes: BookChangesService,
    private readonly readingAttempts: ReadingAttemptEventsService,
    private readonly users: UserEventsService,
  ) {}

  onModuleInit() {
    this.users.on(USER_DELETED, this.userDeleted);
  }
  onModuleDestroy() {
    this.users.off(USER_DELETED, this.userDeleted);
  }
  private readonly userDeleted = (event: UserDeletionEvent) => event.waitFor(this.clearUser(event.userId));

  async detail(bookId: number, user: RequestUser): Promise<MangaBook> {
    const book = await this.books.owned(user.id, { bookId });
    const [saved, download] = await Promise.all([this.chapterRepo.savedChapter(book, user.id), this.downloads.statusForBook(book)]);
    if (saved) book.currentChapter = { id: saved.id, ordinal: saved.ordinal };
    book.download = download;
    return book;
  }

  async chapters(bookId: number, query: MangaPageDto, user: RequestUser) {
    assertMangaAccess(user);
    await this.books.owned(user.id, { bookId });
    return this.chapterRepo.list(bookId, query);
  }

  async add(params: MangaTitleParamsDto, user: RequestUser, options: AddMangaTitleOptions = {}): Promise<MangaBook> {
    assertMangaAccess(user);
    const { repositoryId, sourceId, mangaId } = params;
    const mode = options.splitMode === 'volumes' ? 'volumes' : 'single';
    const fields = `userId=${user.id} repositoryId=${repositoryId} sourceId=${sourceId} mangaId=${mangaId} splitMode=${mode}`;
    return this.locks.withLock(`manga:add:${user.id}:${repositoryId}:${sourceId}:${mangaId}`, () =>
      mangaOperation(
        this.logger,
        'manga.add',
        fields,
        async () => {
          const existing = (await this.books.lookup(user.id, params, [mangaId])).get(mangaId);
          if (existing) return this.detail(existing.bookId, user);
          const data = await this.catalog.fetch(params, user);
          if (!data.chapters.length) throw new BadRequestException('This title has no chapters to read');
          const { bookId, createdBookIds } = await this.books.add(user, params, data, options);
          if (createdBookIds.length) {
            await this.populateBookDirsAndCovers(user, params, createdBookIds, data.title.hasCover);
            if (options.download === true) this.downloads.enqueue(user.id, createdBookIds);
            this.changes.notify({ userId: user.id });
          }
          return this.detail(bookId, user);
        },
        (book) => `bookId=${book.bookId} volumes=${book.volumeCount ?? 1} chapters=${book.chapterCount}`,
      ),
    );
  }

  async refresh(bookId: number, user: RequestUser): Promise<MangaRefreshResult> {
    assertMangaAccess(user);
    const book = await this.books.owned(user.id, { bookId });
    const lockKey =
      book.splitMode === 'volumes'
        ? `manga:refresh:${user.id}:${book.repositoryId ?? 'none'}:${book.sourceId}:${book.mangaId}`
        : bookOperationLockKey(bookId);
    return this.locks.withLock(lockKey, () =>
      mangaOperation(
        this.logger,
        'manga.refresh',
        `bookId=${bookId} userId=${user.id} splitMode=${book.splitMode ?? 'single'}`,
        async () => {
          const current = await this.books.owned(user.id, { bookId });
          if (!current.available || current.repositoryId === null) throw new ServiceUnavailableException('The manga source is disconnected');
          const beforeStats = await this.cacheRepo.bookStats(bookId);
          const wasDownloaded =
            (current.chapterCount > 0 && beforeStats.cachedChapters >= current.chapterCount) || this.downloads.isQueuedOrActive(bookId);
          const params: MangaTitleParamsDto = { repositoryId: current.repositoryId, sourceId: current.sourceId, mangaId: current.mangaId };
          const data = await this.catalog.fetch(params, user);
          const result = await this.books.refresh(user, current, data);
          if (result.invalidatedBookIds.length) {
            await mapWithConcurrency(result.invalidatedBookIds, 4, (id) => rm(this.storage.archive(user.id, id), { force: true }));
          }
          if (result.createdBookIds.length) {
            await this.populateBookDirsAndCovers(user, params, result.createdBookIds, data.title.hasCover);
          }
          if (result.addedChapters > 0) {
            if (wasDownloaded) this.downloads.enqueue(user.id, [...new Set([bookId, ...result.createdBookIds])]);
            this.changes.notify({ userId: user.id });
          }
          const updated = await this.detail(bookId, user);
          return { ...updated, addedChapters: result.addedChapters, addedVolumes: result.addedVolumes };
        },
        (result) => `chapters=${result.chapterCount} addedChapters=${result.addedChapters ?? 0} addedVolumes=${result.addedVolumes ?? 0}`,
      ),
    );
  }

  async remove(bookId: number, user: RequestUser, scope: 'book' | 'series' = 'book') {
    assertMangaAccess(user);
    const book = await this.books.owned(user.id, { bookId });
    const lockKey =
      scope === 'series' ? `manga:remove:${user.id}:${book.repositoryId ?? 'none'}:${book.sourceId}:${book.mangaId}` : bookOperationLockKey(bookId);
    return this.locks.withLock(lockKey, () =>
      mangaOperation(
        this.logger,
        'manga.remove',
        `bookId=${bookId} userId=${user.id} scope=${scope}`,
        async () => {
          const current = await this.books.owned(user.id, { bookId });
          const removedIds = await this.books.remove(user.id, current, scope);
          this.downloads.cancelBooks(removedIds);
          this.readingAttempts.notifyChanged(user.id);
          this.changes.notify({ userId: user.id });
          await mapWithConcurrency(removedIds, 4, async (id) => {
            await Promise.all([rm(this.storage.book(user.id, id), { force: true, recursive: true }), this.covers.removeCoverDirectory(id)]);
          });
          return removedIds.length;
        },
        (removed) => `removed=${removed}`,
      ),
    );
  }

  private async populateBookDirsAndCovers(user: RequestUser, params: MangaTitleParamsDto, bookIds: number[], hasCover: boolean) {
    // The directory also identifies this account's cover after a user cascade has committed.
    await mapWithConcurrency(bookIds, 4, (id) => mkdir(this.storage.book(user.id, id), { recursive: true }));
    if (!hasCover) return;
    const startedAt = Date.now();
    try {
      const image = await this.catalog.cover(params, user);
      await mapWithConcurrency(bookIds, 4, (id) => this.metadata.saveExtractedCoverBytes(id, image.data, 'ebook'));
    } catch (error) {
      this.logger.warn(
        `[manga.cover] [fail] bookId=${bookIds[0]} count=${bookIds.length} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="cover unavailable" - kept the manga without a cover`,
      );
    }
  }

  private async clearUser(userId: number) {
    const root = this.storage.library(userId);
    const dir = await opendir(root).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!dir) return;
    await mangaOperation(
      this.logger,
      'manga.clear_user',
      `userId=${userId}`,
      async () => {
        let removed = 0;
        for await (const entry of dir) {
          if (!entry.isDirectory() || !/^[1-9]\d{0,9}$/.test(entry.name)) continue;
          await this.covers.removeCoverDirectory(Number(entry.name));
          removed++;
        }
        await Promise.all([rm(root, { recursive: true, force: true }), rm(this.storage.userBucketsRoot(userId), { recursive: true, force: true })]);
        return removed;
      },
      (removed) => `books=${removed}`,
    );
  }
}
