import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { join } from 'node:path';
import { storageConfig } from '../../config/config';

@Injectable()
export class MangaStorage {
  constructor(@Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>) {}

  library(userId: number): string {
    return join(this.storage.appDataPath, 'manga', String(userId));
  }

  book(userId: number, bookId: number): string {
    return join(this.library(userId), String(bookId));
  }

  archive(userId: number, bookId: number): string {
    return join(this.book(userId, bookId), `manga-${bookId}.cbz`);
  }

  page(userId: number, bookId: number, chapterId: number, pageIndex: number): string {
    return join(this.book(userId, bookId), 'pages', String(chapterId), String(pageIndex));
  }
}
