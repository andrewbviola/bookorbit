import { Injectable, NotFoundException } from '@nestjs/common';

import type { RequestUser } from '../../common/types/request-user';
import { mapWithConcurrency } from '../../common/utils/batch.utils';
import { BookReadService } from '../book/book-read.service';
import { LibraryService } from '../library/library.service';
import { MangaReaderService } from '../manga/manga-reader.service';
import { EmailBookReadRepository } from './email-book-read.repository';

const MANGA_ACCESS_CONCURRENCY = 4;

@Injectable()
export class EmailBookAccessService {
  constructor(
    private readonly bookReadService: BookReadService,
    private readonly libraryService: LibraryService,
    private readonly bookReadRepository: EmailBookReadRepository,
    private readonly mangaReader: MangaReaderService,
  ) {}

  async assertUserCanAccessBook(bookId: number, user: RequestUser): Promise<void> {
    await this.assertUserCanAccessBooks([bookId], user);
  }

  async assertUserCanAccessBooks(bookIds: number[], user: RequestUser): Promise<void> {
    const uniqueBookIds = [...new Set(bookIds)];
    if (uniqueBookIds.length === 0) return;

    const rows = await this.bookReadService.findLibraryIdsByBookIds(uniqueBookIds);
    const libraryByBookId = new Map(rows.map((row) => [row.id, row.libraryId]));
    const missingBookId = uniqueBookIds.find((bookId) => !libraryByBookId.has(bookId));
    if (missingBookId !== undefined) {
      throw new NotFoundException(`Book ${missingBookId} not found`);
    }

    await Promise.all(
      uniqueBookIds.map(async (bookId) => {
        const libraryId = libraryByBookId.get(bookId);
        if (libraryId === undefined) throw new NotFoundException(`Book ${bookId} not found`);
        await this.libraryService.verifyAccess(user, libraryId);
      }),
    );

    if (!user.isSuperuser) {
      await Promise.all(
        uniqueBookIds.map(async (bookId) => {
          const passes = await this.bookReadService.checkBookPassesContentFilters(bookId, user.contentFilters);
          if (!passes) throw new NotFoundException(`Book ${bookId} not found`);
        }),
      );
    }

    // Library access follows ownership alone. The request must also hold manga access, which an API key may lack.
    const mangaFileIds = await this.bookReadRepository.findMangaFileIds(uniqueBookIds);
    await mapWithConcurrency(mangaFileIds, MANGA_ACCESS_CONCURRENCY, (fileId) => this.mangaReader.file(fileId, user));
  }
}
