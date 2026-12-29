import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { storageConfig } from '../../config/config';

@Injectable()
export class MangaStorage {
  constructor(@Inject(storageConfig.KEY) private readonly storage: ConfigType<typeof storageConfig>) {}

  private root(): string {
    return this.storage.mangaStoragePath ?? join(this.storage.appDataPath, 'manga');
  }

  library(userId: number): string {
    return join(this.root(), String(userId));
  }

  bucketLibrary(userId: number, bucketKey: string): string {
    if (!bucketKey) return this.library(userId);
    const hash = createHash('sha256').update(bucketKey).digest('hex').slice(0, 16);
    return join(this.root(), 'buckets', String(userId), hash);
  }

  userBucketsRoot(userId: number): string {
    return join(this.root(), 'buckets', String(userId));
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
