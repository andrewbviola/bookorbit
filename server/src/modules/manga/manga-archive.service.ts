import type { MangaBook } from '@bookorbit/types';
import { ConflictException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ZipArchive } from 'archiver';
import { XMLBuilder } from 'fast-xml-parser';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { bookOperationLockKey, FileLockService } from '../../common/services/file-lock.service';
import type { RequestUser } from '../../common/types/request-user';
import { ConcurrencyLimiter } from '../../common/utils/concurrency-limiter';
import { computeFileHash } from '../../common/utils/file-hash.utils';
import { AuthService } from '../auth/auth.service';
import { MangaChaptersRepository } from './manga-chapters.repository';
import { MangaLibraryRepository } from './manga-library.repository';
import { mangaOperation } from './manga-operation';
import { MangaReaderService } from './manga-reader.service';
import { MangaStorage } from './manga-storage';

const ext: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif' };
// Fixed ZIP entry timestamp keeps rebuilt archives byte-identical so existing delivery links stay valid.
const ARCHIVE_ENTRY_DATE = new Date(Date.UTC(2000, 0, 1));

@Injectable()
export class MangaArchiveService {
  private readonly logger = new Logger(MangaArchiveService.name);
  private readonly builds = new ConcurrencyLimiter(1);

  constructor(
    private readonly auth: AuthService,
    private readonly reader: MangaReaderService,
    private readonly chapters: MangaChaptersRepository,
    private readonly books: MangaLibraryRepository,
    private readonly storage: MangaStorage,
    private readonly locks: FileLockService,
  ) {}

  async ensureForAccount(fileId: number, userId: number): Promise<void> {
    const user = await this.auth.findActingUser(userId);
    if (!user) throw new ForbiddenException('Account unavailable');
    await this.ensure(fileId, user);
  }

  async ensure(fileId: number, user: RequestUser) {
    const book = await this.reader.file(fileId, user);
    await this.locks.withLock(bookOperationLockKey(book.bookId), async () => {
      const current = await this.reader.file(fileId, user);
      const info = await this.books.archiveInfo(user.id, fileId);
      const path = this.storage.archive(user.id, current.bookId);
      if (info.path !== path) throw new ConflictException('The manga storage path changed');
      const stats = await stat(path, { bigint: true }).catch(() => null);
      if (
        stats &&
        info.size !== null &&
        info.mtime !== null &&
        Number(stats.size) === info.size &&
        Number(stats.mtimeMs) === info.mtime.getTime() &&
        stats.ino === info.ino
      ) {
        return;
      }
      await this.builds.run(() =>
        mangaOperation(
          this.logger,
          'manga.archive',
          `bookId=${book.bookId} userId=${user.id} chapters=${current.chapterCount}`,
          () => this.build(user.id, current, path, info.title),
          (result) => `pages=${result.pages} bytes=${result.size}`,
        ),
      );
    });
  }

  private async build(userId: number, book: MangaBook, path: string, title: string | null) {
    const temp = `${path}.${randomUUID()}.tmp`;
    await mkdir(dirname(path), { recursive: true });
    const archive = new ZipArchive({ store: true });
    const output = createWriteStream(temp, { flags: 'wx', mode: 0o600 });
    const done = pipeline(archive, output);
    // Observe output failures even while waiting on a slow source between entries.
    void done.catch(() => undefined);
    let installed = false;
    try {
      const pages = await this.appendChapters(archive, userId, book, title, dirname(path));
      await archive.finalize();
      await done;
      const [{ size, mtime, ino }, fileHash] = await Promise.all([stat(temp, { bigint: true }), computeFileHash(temp)]);
      await rename(temp, path);
      installed = true;
      await this.books.savedArchive(userId, book, { fileHash, sizeBytes: Number(size), mtime, ino });
      return { pages, size };
    } catch (error) {
      archive.abort();
      output.destroy();
      await done.catch(() => undefined);
      await rm(installed ? path : temp, { force: true });
      throw error;
    }
  }

  private async appendChapters(archive: ZipArchive, userId: number, book: MangaBook, title: string | null, folder: string) {
    let ordinal = 0;
    let pages = 0;
    let sinceCheck = Infinity;
    const bookmarks: { '@_Image': number; '@_Bookmark': string }[] = [];
    while (ordinal < book.chapterCount) {
      const batch = await this.chapters.batch(book.bookId, ordinal);
      if (!batch.length) throw new ConflictException('The manga changed during download');
      for (const row of batch) {
        const chapter = await this.reader.withLength(userId, book, row);
        bookmarks.push({ '@_Image': pages, '@_Bookmark': chapter.name });
        const dir = String(chapter.ordinal + 1).padStart(6, '0');
        for (let i = 0; i < chapter.pageCount!; i++) {
          if (sinceCheck >= 32 * 1024 ** 2) {
            const fs = await statfs(folder);
            if (fs.bavail * fs.bsize < 128 * 1024 ** 2) throw new ServiceUnavailableException('Not enough disk space for this CBZ');
            sinceCheck = 0;
          }
          const image = await this.reader.chapterPage(userId, book, chapter, i);
          const name = `${dir}/${String(i + 1).padStart(5, '0')}.${ext[image.contentType]}`;
          if (archive.destroyed) throw new ServiceUnavailableException('The archive could not be written');
          // Wait for each entry so a long series never queues all of its images in memory.
          const appended = once(archive, 'entry');
          archive.append(image.data, { name, store: true, date: ARCHIVE_ENTRY_DATE });
          await appended;
          pages++;
          sinceCheck += image.data.length;
        }
        ordinal++;
      }
    }
    const builder = new XMLBuilder({ ignoreAttributes: false });
    const xml = builder.build({ ComicInfo: { Title: title ?? 'Manga', Manga: 'YesAndRightToLeft', PageCount: pages, Pages: { Page: bookmarks } } });
    archive.append(Buffer.from(xml), { name: 'ComicInfo.xml', store: true, date: ARCHIVE_ENTRY_DATE });
    return pages;
  }
}
