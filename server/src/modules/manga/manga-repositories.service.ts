import type { MangaExtension, MangaExtensionPage, MangaRepositoryAdmin, MangaRepositoryInfo, MangaSource } from '@bookorbit/types';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { decryptAesGcm, encryptAesGcm, parseAesGcmKey } from '../../common/secrets/aes-gcm-secret';
import { FileLockService } from '../../common/services/file-lock.service';
import type { RequestUser } from '../../common/types/request-user';
import { ensureSafeUrl } from '../../common/utils/ssrf.utils';
import { bookRequestConfig } from '../../config/config';
import type { MangaRepositoryRow } from '../../db/schema';
import type { CreateMangaRepositoryDto, MangaPageDto, UpdateMangaExtensionSettingsDto, UpdateMangaRepositoryDto } from './dto/manga.dto';
import { canAccessAdminMangaRepositories } from './manga-access';
import { normalizeExtensionSettingsEntry, normalizeMangaLibraryName, resolveEffectiveSourceSettings } from './manga-extension-settings';
import { mangaOperation } from './manga-operation';
import { MAX_MANGA_REPOSITORIES, MangaRepositoriesRepository } from './manga-repositories.repository';
import { SuwayomiClient, type SuwayomiTarget } from './suwayomi.client';

function view(row: MangaRepositoryRow): MangaRepositoryAdmin {
  const { id, name, baseUrl, indexUrl, allowPrivateAddress, enabled, adminOnly, libraryName, hideFromRecents, extensionSettings, sources } = row;
  return {
    id,
    name,
    baseUrl,
    indexUrl,
    allowPrivateAddress,
    enabled,
    adminOnly,
    libraryName,
    hideFromRecents,
    extensionSettings,
    sources,
    hasAuthorization: !!row.authorizationEnc,
  };
}

function installedSources(extensions: MangaExtension[]): MangaSource[] {
  const byId = new Map<string, MangaSource>();
  for (const extension of extensions) {
    if (!extension.installed) continue;
    for (const source of extension.sources) {
      byId.set(source.id, { ...source, nsfw: source.nsfw || extension.nsfw, pkgName: extension.pkgName });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.lang.localeCompare(b.lang));
}

async function normalizeUrl(value: string, store: boolean, allowPrivate = false): Promise<string> {
  if (!URL.canParse(value)) throw new BadRequestException('Enter a complete URL');
  const url = new URL(value);
  if (url.username || url.password || url.href.includes('?') || url.href.includes('#')) {
    throw new BadRequestException('URLs must not include credentials, a query or a fragment');
  }
  if (store && url.protocol !== 'https:') throw new BadRequestException('The extension repository must use HTTPS');
  await ensureSafeUrl(url.href, { allowPrivate, blockLinkLocal: true });
  return store ? url.href : url.href.replace(/\/+$/, '');
}

@Injectable()
export class MangaRepositoriesService {
  private readonly logger = new Logger(MangaRepositoriesService.name);
  private readonly key: Buffer | null;
  private readonly extensionsCache = new Map<number, { expiresAt: number; items: MangaExtension[] }>();

  constructor(
    private readonly repo: MangaRepositoriesRepository,
    private readonly client: SuwayomiClient,
    private readonly locks: FileLockService,
    @Inject(bookRequestConfig.KEY) config: ConfigType<typeof bookRequestConfig>,
  ) {
    this.key = parseAesGcmKey(config.encryptionKey);
  }

  async list(): Promise<MangaRepositoryAdmin[]> {
    return (await this.repo.list()).map(view);
  }

  async listEnabled(user: RequestUser): Promise<MangaRepositoryInfo[]> {
    const isAdmin = canAccessAdminMangaRepositories(user);
    const rows = await this.repo.listEnabled(isAdmin);
    if (isAdmin) return rows.map(({ id, name, sources }) => ({ id, name, sources }));
    return rows
      .map((row) => ({
        id: row.id,
        name: row.name,
        sources: row.sources.filter((source) => !resolveEffectiveSourceSettings(row, source).adminOnly),
      }))
      .filter((row, index) => rows[index].sources.length === 0 || row.sources.length > 0);
  }

  async require(id: number): Promise<MangaRepositoryRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundException('Manga repository not found');
    return row;
  }

  async source(repositoryId: number, sourceId: string, user?: RequestUser) {
    const row = await this.require(repositoryId);
    const source = row.sources.find((s) => s.id === sourceId);
    const effective = source ? resolveEffectiveSourceSettings(row, source) : null;
    if (!row.enabled || !source || !effective || (effective.adminOnly && user && !canAccessAdminMangaRepositories(user))) {
      throw new NotFoundException('Manga source is unavailable');
    }
    return { row, source, target: this.target(row) };
  }

  private encrypt(header?: string): string | null {
    if (!header?.trim()) return null;
    if (!this.key) throw new BadRequestException('Set BOOK_REQUEST_ENCRYPTION_KEY before saving a Suwayomi authorization header');
    return encryptAesGcm(this.key, header.trim());
  }

  private target(row: Pick<MangaRepositoryRow, 'baseUrl' | 'authorizationEnc' | 'allowPrivateAddress'>): SuwayomiTarget {
    let authorization: string | null = null;
    if (row.authorizationEnc) {
      try {
        if (this.key) authorization = decryptAesGcm(this.key, row.authorizationEnc);
      } catch {
        authorization = null;
      }
      if (!authorization) throw new ServiceUnavailableException('The saved Suwayomi credentials cannot be opened');
    }
    return { baseUrl: row.baseUrl, authorization, allowPrivateAddress: row.allowPrivateAddress };
  }

  async create(dto: CreateMangaRepositoryDto, userId: number): Promise<MangaRepositoryAdmin> {
    return this.locks.withLock('manga:register', () =>
      mangaOperation(
        this.logger,
        'manga.repository.create',
        `userId=${userId}`,
        async () => {
          const baseUrl = await normalizeUrl(dto.baseUrl, false, dto.allowPrivateAddress);
          const indexUrl = await normalizeUrl(dto.indexUrl, true);
          if (baseUrl.length + indexUrl.length > 2400) throw new BadRequestException('Repository URLs are too long');
          if (await this.repo.findLocation(baseUrl, indexUrl)) throw new ConflictException('This manga repository is already connected');
          if ((await this.repo.list()).length >= MAX_MANGA_REPOSITORIES) throw new ConflictException('Manga repository limit reached');
          const libraryName = normalizeMangaLibraryName(dto.libraryName);
          const values = {
            name: dto.name,
            baseUrl,
            indexUrl,
            authorizationEnc: this.encrypt(dto.authorization),
            enabled: dto.enabled ?? true,
            adminOnly: dto.adminOnly ?? false,
            libraryName,
            hideFromRecents: libraryName ? (dto.hideFromRecents ?? false) : false,
            allowPrivateAddress: dto.allowPrivateAddress ?? false,
            createdBy: userId,
          };
          const target = this.target(values);
          const extensions = await this.client.extensions(target, indexUrl);
          const row = await this.repo.create({ ...values, sources: installedSources(extensions) });
          if (!row) throw new ConflictException('This manga repository is already connected');
          this.remember(row.id, extensions);
          return view(row);
        },
        (result) => `repositoryId=${result.id} sources=${result.sources.length}`,
      ),
    );
  }

  async update(id: number, dto: UpdateMangaRepositoryDto): Promise<MangaRepositoryAdmin> {
    return this.mutate(id, 'update', async (row) => {
      if (Object.values(dto).every((value) => value === undefined)) throw new BadRequestException('Specify a repository setting to change');
      const nextLibraryName = dto.libraryName === undefined ? row.libraryName : normalizeMangaLibraryName(dto.libraryName);
      const nextHideFromRecents = nextLibraryName ? (dto.hideFromRecents ?? row.hideFromRecents) : false;
      const patch: Partial<MangaRepositoryRow> = {
        name: dto.name,
        enabled: dto.enabled,
        adminOnly: dto.adminOnly,
        allowPrivateAddress: dto.allowPrivateAddress,
        ...(dto.libraryName !== undefined ? { libraryName: nextLibraryName } : {}),
        ...(dto.hideFromRecents !== undefined || dto.libraryName !== undefined ? { hideFromRecents: nextHideFromRecents } : {}),
      };
      if (dto.authorization !== undefined) patch.authorizationEnc = this.encrypt(dto.authorization);
      if (dto.authorization !== undefined || dto.allowPrivateAddress !== undefined || (dto.enabled && !row.enabled)) {
        const target = this.target({
          ...row,
          authorizationEnc: patch.authorizationEnc === undefined ? row.authorizationEnc : patch.authorizationEnc,
          allowPrivateAddress: dto.allowPrivateAddress ?? row.allowPrivateAddress,
        });
        const extensions = await this.client.extensions(target, row.indexUrl);
        patch.sources = installedSources(extensions);
        this.remember(id, extensions);
      }
      if (nextLibraryName && nextHideFromRecents !== row.hideFromRecents) {
        await this.repo.syncBucketHideFromRecents(nextLibraryName.toLowerCase(), nextHideFromRecents);
      }
      return patch;
    });
  }

  async extensions(id: number, query: MangaPageDto): Promise<MangaExtensionPage> {
    const row = await this.require(id);
    const cached = this.extensionsCache.get(id);
    let items = cached && cached.expiresAt > Date.now() ? cached.items : undefined;
    if (!items) {
      items = await this.client.extensions(this.target(row), row.indexUrl);
      this.remember(id, items);
    }
    const q = query.q?.toLowerCase();
    const filtered = (
      q ? items.filter((extension) => [extension.name, extension.lang, extension.pkgName].some((v) => v.toLowerCase().includes(q))) : [...items]
    ).sort((a, b) => Number(b.installed) - Number(a.installed));
    const offset = (query.page - 1) * query.limit;
    const pageItems = filtered.slice(offset, offset + query.limit).map((extension) => {
      const settings = row.extensionSettings[extension.pkgName];
      return settings ? { ...extension, settings } : extension;
    });
    return { items: pageItems, total: filtered.length };
  }

  refresh(id: number, pkgName?: string): Promise<MangaRepositoryAdmin> {
    return this.mutate(id, pkgName ? 'install' : 'refresh', async (row) => {
      const target = this.target(row);
      let items = await this.client.extensions(target, row.indexUrl);
      if (pkgName) {
        const extension = items.find((item) => item.pkgName === pkgName);
        if (!extension) throw new NotFoundException('This extension is not part of the repository');
        if (!extension.installed) {
          await this.client.install(target, pkgName);
          items = await this.client.extensions(target, row.indexUrl);
          if (!items.some((item) => item.pkgName === pkgName && item.installed))
            throw new ServiceUnavailableException('Suwayomi has not installed this extension yet. Refresh the repository to check again.');
        }
      }
      this.remember(id, items);
      return { sources: installedSources(items) };
    });
  }

  uninstall(id: number, pkgName: string): Promise<MangaRepositoryAdmin> {
    return this.mutate(id, 'uninstall', async (row) => {
      const target = this.target(row);
      let items = await this.client.extensions(target, row.indexUrl);
      const extension = items.find((item) => item.pkgName === pkgName);
      if (!extension) throw new NotFoundException('This extension is not part of the repository');
      if (extension.installed) {
        await this.client.uninstall(target, pkgName);
        items = await this.client.extensions(target, row.indexUrl);
        if (items.some((item) => item.pkgName === pkgName && item.installed))
          throw new ServiceUnavailableException('Suwayomi has not removed this extension yet. Refresh the repository to check again.');
      }
      this.remember(id, items);
      const nextSettings = { ...row.extensionSettings };
      delete nextSettings[pkgName];
      return { sources: installedSources(items), extensionSettings: nextSettings };
    });
  }

  updateExtensionSettings(id: number, dto: UpdateMangaExtensionSettingsDto): Promise<MangaRepositoryAdmin> {
    return this.mutate(id, 'extension_settings', async (row) => {
      const existing = row.extensionSettings[dto.pkgName] ?? {};
      const merged = {
        adminOnly: dto.adminOnly ?? existing.adminOnly ?? false,
        libraryName: dto.libraryName === undefined ? (existing.libraryName ?? null) : dto.libraryName,
        hideFromRecents: dto.hideFromRecents ?? existing.hideFromRecents ?? false,
      };
      const normalized = normalizeExtensionSettingsEntry(merged);
      const nextSettings = { ...row.extensionSettings };
      if (normalized) nextSettings[dto.pkgName] = normalized;
      else delete nextSettings[dto.pkgName];

      let sources: MangaSource[] | undefined;
      if (row.sources.some((source) => !source.pkgName)) {
        const cached = this.extensionsCache.get(id);
        const items = cached && cached.expiresAt > Date.now() ? cached.items : await this.client.extensions(this.target(row), row.indexUrl);
        this.remember(id, items);
        sources = installedSources(items);
      }

      if (normalized?.libraryName) {
        await this.repo.syncBucketHideFromRecents(normalized.libraryName.toLowerCase(), normalized.hideFromRecents === true);
      }
      return { extensionSettings: nextSettings, ...(sources ? { sources } : {}) };
    });
  }

  async remove(id: number): Promise<void> {
    await this.locks.withLock(`manga:repository:${id}`, () =>
      mangaOperation(
        this.logger,
        'manga.repository.delete',
        `repositoryId=${id}`,
        async () => {
          if (!(await this.repo.remove(id))) throw new NotFoundException('Manga repository not found');
          this.extensionsCache.delete(id);
        },
        () => 'disconnected=true',
      ),
    );
  }

  private async mutate(id: number, event: string, change: (row: MangaRepositoryRow) => Promise<Partial<MangaRepositoryRow>>) {
    return this.locks.withLock(`manga:repository:${id}`, () =>
      mangaOperation(
        this.logger,
        `manga.repository.${event}`,
        `repositoryId=${id}`,
        async () => {
          const row = await this.require(id);
          const patch = await change(row);
          const saved = await this.repo.update(id, patch);
          if (!saved) throw new NotFoundException('Manga repository not found');
          return view(saved);
        },
        (result) => `sources=${result.sources.length} enabled=${result.enabled}`,
      ),
    );
  }

  private remember(id: number, items: MangaExtension[]): void {
    if (this.extensionsCache.size >= 4) this.extensionsCache.delete(this.extensionsCache.keys().next().value!);
    this.extensionsCache.set(id, { expiresAt: Date.now() + 60_000, items });
  }
}
