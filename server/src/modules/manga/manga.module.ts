import { Module } from '@nestjs/common';
import { CommonModule } from '../../common/common.module';
import { BookCoverStoreModule } from '../book-cover-store/book-cover-store.module';
import { MetadataModule } from '../metadata/metadata.module';
import { ReadingAttemptEventsModule } from '../user-book-status/reading-attempt-events.module';
import { UserModule } from '../user/user.module';
import { MangaAdminController } from './manga-admin.controller';
import { MangaArchiveService } from './manga-archive.service';
import { MangaCacheRepository } from './manga-cache.repository';
import { MangaCacheService } from './manga-cache.service';
import { MangaCatalogService } from './manga-catalog.service';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaDownloadService } from './manga-download.service';
import { MangaLibraryRepository } from './manga-library.repository';
import { MangaLibraryService } from './manga-library.service';
import { MangaReaderService } from './manga-reader.service';
import { MangaRepositoriesRepository } from './manga-repositories.repository';
import { MangaRepositoriesService } from './manga-repositories.service';
import { MangaStorage } from './manga-storage';
import { MangaController } from './manga.controller';
import { SuwayomiClient } from './suwayomi.client';

@Module({
  imports: [CommonModule, BookCoverStoreModule, MetadataModule, UserModule, ReadingAttemptEventsModule],
  controllers: [MangaAdminController, MangaController],
  providers: [
    MangaArchiveService,
    MangaCacheRepository,
    MangaCacheService,
    MangaCatalogService,
    MangaChaptersRepository,
    MangaDownloadService,
    MangaLibraryRepository,
    MangaLibraryService,
    MangaReaderService,
    MangaRepositoriesRepository,
    MangaRepositoriesService,
    MangaStorage,
    SuwayomiClient,
  ],
  exports: [MangaArchiveService, MangaDownloadService, MangaLibraryService, MangaReaderService],
})
export class MangaModule {}
