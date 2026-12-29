import { Permission, type MangaBook } from '@bookorbit/types';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../common/types/request-user';
import type { MangaChapterRow } from '../../db/schema';
import { MangaCacheService } from './manga-cache.service';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaLibraryRepository } from './manga-library.repository';
import { MangaReaderService } from './manga-reader.service';
import { MangaRepositoriesService } from './manga-repositories.service';
import { SuwayomiClient } from './suwayomi.client';

const USER: RequestUser = {
  id: 1,
  username: 'andrew',
  isSuperuser: true,
  permissions: [Permission.MangaAccess],
  hasContentRestrictions: false,
};

function makeBook(chapterCount: number): MangaBook {
  return {
    bookId: 385,
    fileId: 552,
    libraryId: 5,
    repositoryId: 1,
    repositoryName: 'Suwayomi',
    sourceId: '4709139914729853090',
    sourceName: 'AllManga',
    mangaId: 6,
    chapterCount,
    refreshedAt: '2026-12-29T00:00:00.000Z',
    available: true,
    splitMode: 'single',
    volumeIndex: 1,
    volumeCount: 1,
    volumeLabel: null,
    chaptersPerVolume: null,
    seriesId: null,
  };
}

function makeChapter(ordinal: number, startPage: number | null, pageCount: number | null): MangaChapterRow {
  return {
    id: 100 + ordinal,
    bookId: 385,
    remoteId: 1000 + ordinal,
    ordinal,
    name: `Chapter ${ordinal + 1}`,
    number: String(ordinal + 1),
    scanlator: null,
    pageCount,
    startPage,
  };
}

describe('MangaReaderService flat mode', () => {
  let service: MangaReaderService;
  let chaptersStore: MangaChapterRow[];
  let library: { owned: ReturnType<typeof vi.fn> };
  let chapters: {
    total: ReturnType<typeof vi.fn>;
    flatStats: ReturnType<typeof vi.fn>;
    atPage: ReturnType<typeof vi.fn>;
    byId: ReturnType<typeof vi.fn>;
    batch: ReturnType<typeof vi.fn>;
    recordLength: ReturnType<typeof vi.fn>;
  };
  let repos: { source: ReturnType<typeof vi.fn> };
  let client: { pages: ReturnType<typeof vi.fn>; image: ReturnType<typeof vi.fn> };
  let cache: { page: ReturnType<typeof vi.fn> };

  function seedChapters(count: number, lengths: Record<number, number> = {}) {
    chaptersStore = [];
    let offset: number | null = 0;
    for (let i = 0; i < count; i++) {
      const length = lengths[i] ?? null;
      chaptersStore.push(makeChapter(i, offset, length));
      offset = offset !== null && length !== null ? offset + length : null;
    }
  }

  beforeEach(async () => {
    seedChapters(3);
    library = { owned: vi.fn().mockImplementation(() => Promise.resolve(makeBook(chaptersStore.length))) };
    chapters = {
      total: vi.fn().mockImplementation(() => {
        const last = chaptersStore[chaptersStore.length - 1];
        return Promise.resolve(last && last.startPage !== null && last.pageCount !== null ? last.startPage + last.pageCount : null);
      }),
      flatStats: vi.fn().mockImplementation(() => {
        let knownChapters = 0;
        let knownPages = 0;
        let unknownChapters = 0;
        for (const row of chaptersStore) {
          if (row.pageCount !== null) {
            knownChapters++;
            knownPages += row.pageCount;
          } else {
            unknownChapters++;
          }
        }
        return Promise.resolve({ knownChapters, knownPages, unknownChapters });
      }),
      atPage: vi.fn().mockImplementation((_bookId: number, pageIndex: number) => {
        const match = [...chaptersStore].reverse().find((row) => row.startPage !== null && row.startPage <= pageIndex);
        if (!match) return Promise.reject(new NotFoundException('Page not found'));
        return Promise.resolve({ ...match });
      }),
      byId: vi.fn().mockImplementation((_bookId: number, id: number) => {
        const match = chaptersStore.find((row) => row.id === id);
        if (!match) return Promise.reject(new NotFoundException('Chapter not found'));
        return Promise.resolve({ ...match });
      }),
      batch: vi.fn().mockImplementation((_bookId: number, from: number, unknownOnly = false) => {
        return Promise.resolve(
          chaptersStore
            .filter((row) => row.ordinal >= from && (!unknownOnly || row.pageCount === null))
            .slice(0, 50)
            .map((row) => ({ ...row })),
        );
      }),
      recordLength: vi.fn().mockImplementation((_userId: number, _book: MangaBook, id: number, pageCount: number) => {
        const target = chaptersStore.find((row) => row.id === id);
        if (!target) return Promise.reject(new NotFoundException('Chapter not found'));
        target.pageCount = pageCount;
        let offset = 0;
        let contiguous = true;
        for (const row of chaptersStore) {
          row.startPage = contiguous ? offset : null;
          if (contiguous && row.pageCount !== null) {
            offset += row.pageCount;
          } else {
            contiguous = false;
          }
        }
        return Promise.resolve({ ...target });
      }),
    };
    repos = {
      source: vi.fn().mockResolvedValue({
        target: { baseUrl: 'http://suwayomi:4567', authorization: null, allowPrivateAddress: true },
      }),
    };
    client = {
      pages: vi.fn().mockImplementation((_target: unknown, remoteId: number) => {
        const ordinal = remoteId - 1000;
        const count = ordinal === 0 ? 25 : 20;
        return Promise.resolve(Array.from({ length: count }, (_, idx) => `/api/v1/manga/6/chapter/${ordinal}/page/${idx}`));
      }),
      image: vi.fn().mockResolvedValue({ data: Buffer.from('img'), contentType: 'image/jpeg' }),
    };
    cache = {
      page: vi.fn().mockImplementation((_u: number, _b: number, _c: number, _p: number, loader: () => Promise<unknown>) => loader()),
    };

    const mod = await Test.createTestingModule({
      providers: [
        MangaReaderService,
        { provide: MangaLibraryRepository, useValue: library },
        { provide: MangaChaptersRepository, useValue: chapters },
        { provide: MangaRepositoriesService, useValue: repos },
        { provide: SuwayomiClient, useValue: client },
        { provide: MangaCacheService, useValue: cache },
      ],
    }).compile();

    service = mod.get(MangaReaderService);
  });

  it('indexes all chapters synchronously for small manga in flat mode', async () => {
    seedChapters(3);

    const result = await service.info(552, USER, false);

    expect(result).toEqual({ pageCount: 65 });
    expect(client.pages).toHaveBeenCalledTimes(3);
  });

  it('fetches only chapter 0 and estimates pageCount for large manga in flat mode', async () => {
    seedChapters(285);

    const result = await service.info(552, USER, false);

    expect(client.pages).toHaveBeenCalledTimes(1);
    expect(client.pages).toHaveBeenCalledWith(expect.anything(), 1000);
    // Chapter 0 has 25 pages; 284 unknown chapters estimated at 25 pages each = 7125
    expect(result).toEqual({ pageCount: 25 + 284 * 25 });
  });

  it('makes zero upstream calls in flat mode when chapter 0 is already known on a large manga', async () => {
    seedChapters(285, { 0: 195 });

    const result = await service.info(552, USER, false);

    expect(client.pages).not.toHaveBeenCalled();
    // Average clamped to 40 pages/chapter for unknown chapters: 195 + 284 * 40
    expect(result).toEqual({ pageCount: 195 + 284 * 40 });
  });

  it('resolves only the next chapter lazily when reading past chapter 0 in flat mode', async () => {
    seedChapters(285, { 0: 25 });

    await service.page(552, 25, USER);

    expect(client.pages).toHaveBeenCalledTimes(1);
    expect(client.pages).toHaveBeenCalledWith(expect.anything(), 1001);
  });

  it('walks only up to the target chapter when jumping a few chapters ahead', async () => {
    seedChapters(285, { 0: 25 });

    // Ch 0: 0..24 (25p), Ch 1: 25..44 (20p), Ch 2: 45..64 (20p) -> page 50 is Ch 2 page 5
    await service.page(552, 50, USER);

    expect(client.pages).toHaveBeenCalledTimes(2);
    expect(client.pages).toHaveBeenNthCalledWith(1, expect.anything(), 1001);
    expect(client.pages).toHaveBeenNthCalledWith(2, expect.anything(), 1002);
  });

  it('rejects extreme unindexed forward jumps without hammering Suwayomi', async () => {
    seedChapters(285, { 0: 25 });

    await expect(service.page(552, 2000, USER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(client.pages).toHaveBeenCalledTimes(11);
  });
});
