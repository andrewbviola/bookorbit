import type { MangaBook, MangaDownloadState, MangaDownloadStatus } from '@bookorbit/types';
import { Injectable, Logger, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { assertMangaAccess } from './manga-access';
import { MangaCacheRepository } from './manga-cache.repository';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaLibraryRepository } from './manga-library.repository';
import { MangaReaderService } from './manga-reader.service';

const PAGE_DELAY_MS = 150;
const CHAPTER_DELAY_MS = 1_500;
const RETRY_DELAY_MS = 5_000;
const MAX_CONSECUTIVE_CHAPTER_FAILURES = 3;

interface QueuedJob {
  userId: number;
  bookId: number;
}

interface ActiveJob extends QueuedJob {
  abort: AbortController;
  currentChapterOrdinal: number | null;
  currentChapterName: string | null;
}

@Injectable()
export class MangaDownloadService implements OnModuleDestroy {
  private readonly logger = new Logger(MangaDownloadService.name);
  private readonly queue: QueuedJob[] = [];
  private readonly failures = new Map<number, string>();
  private active: ActiveJob | null = null;
  private draining = false;
  private destroyed = false;
  private pageDelayMs = PAGE_DELAY_MS;
  private chapterDelayMs = CHAPTER_DELAY_MS;
  private retryDelayMs = RETRY_DELAY_MS;

  constructor(
    private readonly library: MangaLibraryRepository,
    private readonly chapters: MangaChaptersRepository,
    private readonly cacheRepo: MangaCacheRepository,
    private readonly reader: MangaReaderService,
    private readonly changes: BookChangesService,
  ) {}

  onModuleDestroy() {
    this.destroyed = true;
    this.queue.length = 0;
    this.active?.abort.abort();
  }

  /** Exposed for unit tests to avoid real sleeps. */
  setDelaysForTest(pageMs: number, chapterMs: number, retryMs: number) {
    this.pageDelayMs = pageMs;
    this.chapterDelayMs = chapterMs;
    this.retryDelayMs = retryMs;
  }

  async status(bookId: number, user: RequestUser): Promise<MangaDownloadStatus> {
    assertMangaAccess(user);
    const book = await this.library.owned(user.id, { bookId });
    return this.statusForBook(book);
  }

  async statusForBook(book: MangaBook): Promise<MangaDownloadStatus> {
    const stats = await this.cacheRepo.bookStats(book.bookId);
    const isActive = this.active?.bookId === book.bookId;
    const isQueued = this.queue.some((item) => item.bookId === book.bookId);
    const lastError = this.failures.get(book.bookId) ?? null;

    let state: MangaDownloadState;
    if (isActive) {
      state = 'downloading';
    } else if (isQueued) {
      state = 'queued';
    } else if (book.chapterCount > 0 && stats.cachedChapters >= book.chapterCount) {
      state = 'completed';
    } else if (lastError) {
      state = 'failed';
    } else {
      state = 'idle';
    }

    return {
      bookId: book.bookId,
      state,
      cachedChapters: stats.cachedChapters,
      totalChapters: book.chapterCount,
      cachedPages: stats.cachedPages,
      cachedBytes: stats.cachedBytes,
      currentChapterOrdinal: isActive ? (this.active?.currentChapterOrdinal ?? null) : null,
      currentChapterName: isActive ? (this.active?.currentChapterName ?? null) : null,
      lastError,
    };
  }

  async start(bookId: number, user: RequestUser): Promise<MangaDownloadStatus> {
    assertMangaAccess(user);
    const book = await this.library.owned(user.id, { bookId });
    if (!book.available || book.repositoryId === null) {
      throw new ServiceUnavailableException('The manga source is disconnected');
    }
    this.enqueue(user.id, [bookId]);
    return this.statusForBook(book);
  }

  enqueue(userId: number, bookIds: number[]): void {
    if (this.destroyed) return;
    let added = false;
    for (const bookId of bookIds) {
      this.failures.delete(bookId);
      if (this.active?.bookId === bookId || this.queue.some((item) => item.bookId === bookId)) continue;
      this.queue.push({ userId, bookId });
      added = true;
    }
    if (added) void this.drain();
  }

  async cancel(bookId: number, user: RequestUser): Promise<MangaDownloadStatus> {
    assertMangaAccess(user);
    const book = await this.library.owned(user.id, { bookId });
    this.cancelBooks([bookId]);
    return this.statusForBook(book);
  }

  cancelBooks(bookIds: number[]): void {
    if (!bookIds.length) return;
    const ids = new Set(bookIds);
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (ids.has(this.queue[i].bookId)) this.queue.splice(i, 1);
    }
    for (const id of ids) this.failures.delete(id);
    if (this.active && ids.has(this.active.bookId)) {
      this.active.abort.abort();
    }
  }

  isQueuedOrActive(bookId: number): boolean {
    return this.active?.bookId === bookId || this.queue.some((item) => item.bookId === bookId);
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (!this.destroyed && this.queue.length > 0) {
        const next = this.queue.shift()!;
        const abort = new AbortController();
        this.active = { ...next, abort, currentChapterOrdinal: null, currentChapterName: null };
        try {
          await this.downloadBook(next.userId, next.bookId, abort.signal);
        } finally {
          if (this.active?.bookId === next.bookId) this.active = null;
        }
      }
    } finally {
      this.draining = false;
      if (!this.destroyed && this.queue.length > 0) void this.drain();
    }
  }

  private async downloadBook(userId: number, bookId: number, signal: AbortSignal): Promise<void> {
    const startedAt = Date.now();
    this.logger.log(`[manga.download] [start] bookId=${bookId} userId=${userId} - background chapter download started`);
    let downloadedChapters = 0;
    let downloadedPages = 0;
    let consecutiveFailures = 0;
    try {
      const book = await this.library.owned(userId, { bookId });
      if (!book.available || book.repositoryId === null) {
        this.failures.set(bookId, 'The manga source is disconnected');
        return;
      }

      let from = 0;
      while (!signal.aborted && from < book.chapterCount) {
        const batch = await this.chapters.batch(bookId, from, false);
        if (!batch.length) break;

        for (const chapter of batch) {
          if (signal.aborted) break;
          const cachedIndices = await this.cacheRepo.cachedPageIndices(chapter.id);
          if (chapter.pageCount !== null && cachedIndices.size >= chapter.pageCount) {
            continue;
          }

          if (this.active?.bookId === bookId) {
            this.active.currentChapterOrdinal = chapter.ordinal;
            this.active.currentChapterName = chapter.name;
          }

          const result = await this.downloadChapterWithRetry(userId, book, chapter, cachedIndices, signal);
          if (signal.aborted) break;
          if (result.ok) {
            consecutiveFailures = 0;
            downloadedChapters++;
            downloadedPages += result.pagesFetched;
            if (chapter.ordinal < book.chapterCount - 1) {
              await abortableDelay(this.chapterDelayMs, signal);
            }
          } else {
            consecutiveFailures++;
            this.logger.warn(
              `[manga.download] [fail] bookId=${bookId} userId=${userId} chapterId=${chapter.id} ordinal=${chapter.ordinal} consecutiveFailures=${consecutiveFailures} error="${sanitizeLogValue(result.error)}" - chapter download failed`,
            );
            if (consecutiveFailures >= MAX_CONSECUTIVE_CHAPTER_FAILURES) {
              this.failures.set(bookId, result.error);
              return;
            }
          }
        }
        from = batch[batch.length - 1].ordinal + 1;
      }

      if (!signal.aborted && downloadedChapters > 0) {
        this.changes.notify({ userId });
      }
      this.logger.log(
        `[manga.download] [end] bookId=${bookId} userId=${userId} durationMs=${Date.now() - startedAt} downloadedChapters=${downloadedChapters} downloadedPages=${downloadedPages} aborted=${signal.aborted} - background chapter download completed`,
      );
    } catch (error) {
      if (signal.aborted) return;
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const message = error instanceof Error ? error.message : 'Download failed';
      this.failures.set(bookId, message);
      this.logger.warn(
        `[manga.download] [fail] bookId=${bookId} userId=${userId} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - background chapter download failed`,
      );
    }
  }

  private async downloadChapterWithRetry(
    userId: number,
    book: MangaBook,
    chapter: Awaited<ReturnType<MangaChaptersRepository['batch']>>[number],
    cachedIndices: Set<number>,
    signal: AbortSignal,
  ): Promise<{ ok: true; pagesFetched: number } | { ok: false; error: string }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) return { ok: true, pagesFetched: 0 };
      try {
        const resolved = chapter.pageCount === null ? await this.reader.withLength(userId, book, chapter) : chapter;
        const count = resolved.pageCount ?? 0;
        let pagesFetched = 0;
        for (let pageIndex = 0; pageIndex < count; pageIndex++) {
          if (signal.aborted) return { ok: true, pagesFetched };
          if (cachedIndices.has(pageIndex)) continue;
          await this.reader.chapterPage(userId, book, resolved, pageIndex);
          cachedIndices.add(pageIndex);
          pagesFetched++;
          if (pageIndex < count - 1) {
            await abortableDelay(this.pageDelayMs, signal);
          }
        }
        return { ok: true, pagesFetched };
      } catch (error) {
        if (signal.aborted) return { ok: true, pagesFetched: 0 };
        const message = error instanceof Error ? error.message : 'Chapter download failed';
        if (attempt === 0) {
          await abortableDelay(this.retryDelayMs, signal);
          continue;
        }
        return { ok: false, error: message };
      }
    }
    return { ok: false, error: 'Chapter download failed' };
  }
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
