import type { MangaBrowsePage, MangaTitleDetail } from '@bookorbit/types';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { ConcurrencyLimiter } from '../../common/utils/concurrency-limiter';
import type { MangaBrowseDto, MangaSourceParamsDto, MangaTitleParamsDto } from './dto/manga.dto';
import { assertMangaAccess } from './manga-access';
import { MangaLibraryRepository } from './manga-library.repository';
import { MangaRepositoriesService } from './manga-repositories.service';
import { SuwayomiClient } from './suwayomi.client';

@Injectable()
export class MangaCatalogService {
  private readonly verifiedCovers = new Map<string, number>();
  private readonly covers = new ConcurrencyLimiter(4);

  constructor(
    private readonly repos: MangaRepositoriesService,
    private readonly library: MangaLibraryRepository,
    private readonly client: SuwayomiClient,
  ) {}

  repositories(user: RequestUser) {
    assertMangaAccess(user);
    return this.repos.listEnabled(user);
  }

  async browse(params: MangaSourceParamsDto, query: MangaBrowseDto, user: RequestUser): Promise<MangaBrowsePage> {
    assertMangaAccess(user);
    const { repositoryId, sourceId } = params;
    const { target, source } = await this.repos.source(repositoryId, sourceId, user);
    if (query.mode === 'latest' && !source.supportsLatest) throw new BadRequestException('This source has no latest list');
    if (query.mode === 'search' && !query.q) throw new BadRequestException('Enter a search term');
    const page = await this.client.browse(target, sourceId, query.page, query.mode, query.q);
    const items = page.items.filter((item) => item.sourceId === sourceId);
    const saved = await this.library.lookup(
      user.id,
      params,
      items.map((item) => item.id),
    );
    for (const item of items) {
      if (item.hasCover) this.rememberCover({ ...params, mangaId: item.id });
    }
    return {
      items: items.map((item) => {
        const entry = saved.get(item.id);
        return { ...item, bookId: entry?.bookId ?? null, seriesId: entry?.seriesId ?? null };
      }),
      hasNextPage: page.hasNextPage,
    };
  }

  async detail(params: MangaTitleParamsDto, user: RequestUser): Promise<MangaTitleDetail> {
    const { title, chapters } = await this.fetch(params, user);
    const saved = await this.library.lookup(user.id, params, [title.id]);
    const entry = saved.get(title.id);
    return { ...title, chapterCount: chapters.length, bookId: entry?.bookId ?? null, seriesId: entry?.seriesId ?? null };
  }

  async fetch(params: MangaTitleParamsDto, user: RequestUser) {
    assertMangaAccess(user);
    const { repositoryId, sourceId, mangaId } = params;
    const { row, source, target } = await this.repos.source(repositoryId, sourceId, user);
    const { title, chapters } = await this.client.details(target, mangaId);
    if (title.id !== mangaId || title.sourceId !== sourceId) throw new NotFoundException('Title not found in this source');
    if (title.hasCover) this.rememberCover(params);
    return { title, chapters, repositoryName: row.name, source, target };
  }

  async cover(params: MangaTitleParamsDto, user: RequestUser) {
    assertMangaAccess(user);
    const { repositoryId, sourceId, mangaId } = params;
    const { target } = await this.repos.source(repositoryId, sourceId, user);
    // A Suwayomi ID alone could identify a title outside every configured repository.
    if ((this.verifiedCovers.get(this.key(params)) ?? 0) <= Date.now()) throw new NotFoundException('Reopen this title to view its cover');
    return this.covers.run(() => this.client.thumbnail(target, mangaId));
  }

  private key(params: MangaTitleParamsDto): string {
    return `${params.repositoryId}:${params.sourceId}:${params.mangaId}`;
  }

  private rememberCover(params: MangaTitleParamsDto) {
    if (this.verifiedCovers.size >= 5_000) this.verifiedCovers.delete(this.verifiedCovers.keys().next().value!);
    this.verifiedCovers.set(this.key(params), Date.now() + 30 * 60_000);
  }
}
