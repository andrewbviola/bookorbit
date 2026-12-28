import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { FileLockService } from '../../common/services/file-lock.service';
import { ConcurrencyLimiter } from '../../common/utils/concurrency-limiter';
import { storageConfig } from '../../config/config';
import { MangaCacheRepository } from './manga-cache.repository';
import { MangaStorage } from './manga-storage';
import type { SuwayomiImage } from './suwayomi.client';

export type MangaPageImage = SuwayomiImage & { etag: string };

@Injectable()
export class MangaCacheService {
  private readonly logger = new Logger(MangaCacheService.name);
  private readonly inFlight = new Map<string, Promise<MangaPageImage>>();
  private readonly downloads = new ConcurrencyLimiter(4);
  private nextSweep = 0;
  private pendingBytes = 0;

  constructor(
    private readonly repo: MangaCacheRepository,
    private readonly storage: MangaStorage,
    private readonly locks: FileLockService,
    @Inject(storageConfig.KEY) private readonly config: ConfigType<typeof storageConfig>,
  ) {}

  async page(userId: number, bookId: number, chapterId: number, pageIndex: number, load: () => Promise<SuwayomiImage>): Promise<MangaPageImage> {
    const path = this.storage.page(userId, bookId, chapterId, pageIndex);
    const current = this.inFlight.get(path);
    if (current) return current;
    if (this.inFlight.size >= 128) throw new ServiceUnavailableException('Too many manga pages are loading. Try again shortly.');
    const work = this.locks.withLock(path, async () => {
      const cached = await this.repo.find(chapterId, pageIndex);
      if (cached) {
        const data = await readFile(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (data && data.length === cached.bytes) {
          if (Date.now() - cached.accessedAt.getTime() > 60_000) await this.repo.touch(chapterId, pageIndex);
          return { data, contentType: cached.contentType, etag: cached.etag };
        }
        await this.repo.evict(chapterId, pageIndex, cached.etag);
      }
      return this.downloads.run(async () => {
        const image = await load();
        const etag = `"manga-${createHash('sha256').update(image.data).digest('base64url')}"`;
        const bytes = image.data.length;
        if (bytes <= this.config.mangaCacheBytes) {
          await mkdir(dirname(path), { recursive: true });
          const temp = `${path}.${randomUUID()}.tmp`;
          try {
            await writeFile(temp, image.data, { flag: 'wx', mode: 0o600 });
            await rename(temp, path);
            await this.repo.put({ chapterId, pageIndex, etag, bytes, contentType: image.contentType });
          } catch (error) {
            await Promise.all([rm(temp, { force: true }), rm(path, { force: true })]);
            throw error;
          }
          this.scheduleSweep(bytes);
        }
        return { ...image, etag };
      });
    });
    this.inFlight.set(path, work);
    try {
      return await work;
    } finally {
      this.inFlight.delete(path);
    }
  }

  private scheduleSweep(bytes: number) {
    this.pendingBytes += bytes;
    if (this.nextSweep > Date.now() && this.pendingBytes < Math.min(32 * 1024 ** 2, this.config.mangaCacheBytes / 10)) return;
    const started = Date.now();
    const work = this.locks.tryWithLock('manga:evict', async () => {
      this.pendingBytes = 0;
      this.nextSweep = Date.now() + 60_000;
      let used = await this.repo.usage();
      if (used <= this.config.mangaCacheBytes) return;
      const target = this.config.mangaCacheBytes * 0.9;
      this.logger.log(`[manga.cache_evict] [start] bytes=${used} limit=${this.config.mangaCacheBytes} - pruning manga cache`);
      let removed = 0;
      while (used > target) {
        const batch = await this.repo.oldest();
        if (!batch.length) break;
        for (const item of batch) {
          const { userId, bookId, chapterId, pageIndex, etag, bytes } = item;
          const path = this.storage.page(userId, bookId, chapterId, pageIndex);
          await this.locks.withLock(path, async () => {
            if (await this.repo.evict(chapterId, pageIndex, etag)) {
              await rm(path, { force: true });
              used -= bytes;
              removed++;
            }
          });
          if (used <= target) break;
        }
      }
      this.logger.log(`[manga.cache_evict] [end] durationMs=${Date.now() - started} removed=${removed} bytes=${used} - pruned manga cache`);
    });
    void work?.catch((error: unknown) =>
      this.logger.warn(
        `[manga.cache_evict] [fail] durationMs=${Date.now() - started} errorClass=${error instanceof Error ? error.name : 'Unknown'} error="could not prune cache" - eviction failed`,
      ),
    );
  }
}
