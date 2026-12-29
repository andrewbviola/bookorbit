import { Permission, type MangaBook } from '@bookorbit/types';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookChangesService } from '../../common/book-changes/book-changes.service';
import type { RequestUser } from '../../common/types/request-user';
import type { MangaChapterRow } from '../../db/schema';
import { MangaCacheRepository } from './manga-cache.repository';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaDownloadService } from './manga-download.service';
import { MangaLibraryRepository } from './manga-library.repository';
import { MangaReaderService } from './manga-reader.service';

const USER: RequestUser = {
  id: 1,
  username: 'andrew',
  isSuperuser: true,
  permissions: [Permission.MangaAccess],
  hasContentRestrictions: false,
};

function makeBook(overrides: Partial<MangaBook> = {}): MangaBook {
  return {
    bookId: 382,
    fileId: 549,
    libraryId: 5,
    repositoryId: 1,
    repositoryName: 'Suwayomi',
    sourceId: '4709139914729853090',
    sourceName: 'MangaDex',
    mangaId: 25,
    chapterCount: 2,
    refreshedAt: '2026-12-29T00:00:00.000Z',
    available: true,
    splitMode: 'single',
    volumeIndex: 1,
    volumeCount: 1,
    volumeLabel: null,
    chaptersPerVolume: null,
    seriesId: null,
    ...overrides,
  };
}

function makeChapter(ordinal: number, pageCount: number | null = 2): MangaChapterRow {
  return {
    id: 500 + ordinal,
    bookId: 382,
    remoteId: 900 + ordinal,
    ordinal,
    name: `Chapter ${ordinal + 1}`,
    number: String(ordinal + 1),
    scanlator: null,
    pageCount,
    startPage: ordinal === 0 ? 0 : null,
  };
}

describe('MangaDownloadService', () => {
  let service: MangaDownloadService;
  let book: MangaBook;
  let chapterRows: MangaChapterRow[];
  let cachedPagesByChapter: Map<number, Set<number>>;
  let library: { owned: ReturnType<typeof vi.fn> };
  let chapters: { batch: ReturnType<typeof vi.fn> };
  let cacheRepo: { bookStats: ReturnType<typeof vi.fn>; cachedPageIndices: ReturnType<typeof vi.fn> };
  let reader: { withLength: ReturnType<typeof vi.fn>; chapterPage: ReturnType<typeof vi.fn> };
  let changes: { notify: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    book = makeBook();
    chapterRows = [makeChapter(0, 2), makeChapter(1, null)];
    cachedPagesByChapter = new Map();

    library = { owned: vi.fn().mockImplementation(() => Promise.resolve(book)) };
    chapters = {
      batch: vi.fn().mockImplementation((_bookId: number, from: number) => Promise.resolve(chapterRows.filter((row) => row.ordinal >= from))),
    };
    cacheRepo = {
      bookStats: vi.fn().mockImplementation(() => {
        let cachedChapters = 0;
        let cachedPages = 0;
        for (const row of chapterRows) {
          const count = cachedPagesByChapter.get(row.id)?.size ?? 0;
          cachedPages += count;
          if (row.pageCount !== null && count >= row.pageCount) cachedChapters++;
        }
        return Promise.resolve({ cachedChapters, cachedPages, cachedBytes: cachedPages * 1000 });
      }),
      cachedPageIndices: vi.fn().mockImplementation((chapterId: number) => Promise.resolve(new Set(cachedPagesByChapter.get(chapterId) ?? []))),
    };
    reader = {
      withLength: vi.fn().mockImplementation((_userId: number, _book: MangaBook, chapter: MangaChapterRow) => {
        const target = chapterRows.find((row) => row.id === chapter.id)!;
        target.pageCount = 2;
        return Promise.resolve({ ...target });
      }),
      chapterPage: vi.fn().mockImplementation((_userId: number, _book: MangaBook, chapter: MangaChapterRow, pageIndex: number) => {
        const set = cachedPagesByChapter.get(chapter.id) ?? new Set<number>();
        set.add(pageIndex);
        cachedPagesByChapter.set(chapter.id, set);
        return Promise.resolve({ data: Buffer.from('img'), contentType: 'image/jpeg', etag: '"e"' });
      }),
    };
    changes = { notify: vi.fn() };

    const mod = await Test.createTestingModule({
      providers: [
        MangaDownloadService,
        { provide: MangaLibraryRepository, useValue: library },
        { provide: MangaChaptersRepository, useValue: chapters },
        { provide: MangaCacheRepository, useValue: cacheRepo },
        { provide: MangaReaderService, useValue: reader },
        { provide: BookChangesService, useValue: changes },
      ],
    }).compile();

    service = mod.get(MangaDownloadService);
    service.setDelaysForTest(0, 0, 0);
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('downloads uncached chapters sequentially and skips already cached pages', async () => {
    cachedPagesByChapter.set(500, new Set([0]));

    await service.start(382, USER);
    await vi.waitFor(async () => {
      expect((await service.status(382, USER)).state).toBe('completed');
    });

    expect(reader.withLength).toHaveBeenCalledTimes(1);
    expect(reader.chapterPage).toHaveBeenCalledTimes(3);
    const status = await service.status(382, USER);
    expect(status).toMatchObject({ state: 'completed', cachedChapters: 2, totalChapters: 2, cachedPages: 4, cachedBytes: 4000, lastError: null });
    expect(changes.notify).toHaveBeenCalledWith({ userId: 1 });
  });

  it('stops after 3 consecutive chapter failures and records the error', async () => {
    book = makeBook({ chapterCount: 5 });
    chapterRows = [makeChapter(0, 1), makeChapter(1, 1), makeChapter(2, 1), makeChapter(3, 1), makeChapter(4, 1)];
    reader.chapterPage.mockRejectedValue(new Error('Source rate limited'));

    await service.start(382, USER);
    await vi.waitFor(async () => {
      expect((await service.status(382, USER)).state).toBe('failed');
    });

    const status = await service.status(382, USER);
    expect(status.lastError).toBe('Source rate limited');
    // 3 chapters * 2 attempts each = 6 calls, stopped before chapters 3 & 4
    expect(reader.chapterPage).toHaveBeenCalledTimes(6);
  });

  it('rejects starting a download when the source is disconnected', async () => {
    book = makeBook({ available: false, repositoryId: null });
    await expect(service.start(382, USER)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
