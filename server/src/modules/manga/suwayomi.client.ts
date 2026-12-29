import { BadGatewayException, BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { MangaExtension } from '@bookorbit/types';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { isEntityId, isPackageName, isSourceId, parseChapter, parseExtension, parseTitle } from './suwayomi.parse';
import { getImage, invalidResponse, isRecord, postGraphql, SuwayomiSchemaException } from './suwayomi.transport';
import type { SuwayomiBrowseMode, SuwayomiBrowsePage, SuwayomiDetails, SuwayomiImage, SuwayomiTarget } from './suwayomi.types';

export type {
  SuwayomiBrowseMode,
  SuwayomiBrowsePage,
  SuwayomiChapter,
  SuwayomiDetails,
  SuwayomiImage,
  SuwayomiTarget,
  SuwayomiTitle,
} from './suwayomi.types';

/** A source call goes out to a website, sometimes through a challenge solver, before Suwayomi answers. */
const SOURCE_TIMEOUT_MS = 60_000;
const REPOSITORY_TIMEOUT_MS = 90_000;
const INSTALL_TIMEOUT_MS = 180_000;

const MAX_EXTENSIONS = 5_000;
const MAX_CHAPTERS = 10_000;
const MAX_BROWSE_TITLES = 100;
const MAX_BROWSE_PAGE = 10_000;
const MAX_PAGES = 5_000;
const MAX_QUERY_LENGTH = 500;
const MAX_INDEX_URL_LENGTH = 2_048;
const MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024;
const MAX_PAGE_BYTES = 32 * 1024 * 1024;

const PAGE_PATH = /^\/api\/v1\/manga\/\d{1,10}\/chapter\/\d{1,10}\/page\/\d{1,10}$/;

const BROWSE_TYPES: Record<SuwayomiBrowseMode, string> = { popular: 'POPULAR', latest: 'LATEST', search: 'SEARCH' };

const TITLE_FIELDS = 'id sourceId title author artist description genre status thumbnailUrl';
const CHAPTER_FIELDS = 'id name chapterNumber scanlator sourceOrder pageCount';

const ADD_STORE = `mutation AddStore($indexUrl: String!) {
  addExtensionStore(input: { indexUrl: $indexUrl }) { extensionStore { indexUrl } }
}`;
const FETCH_EXTENSIONS = `mutation FetchExtensions {
  fetchExtensions(input: {}) {
    extensions {
      storeIndexUrl pkgName name lang isInstalled contentWarning
      source { nodes { id name lang supportsLatest contentWarning } }
    }
  }
}`;
const INSTALL_EXTENSION = `mutation InstallExtension($pkgName: String!) {
  updateExtension(input: { id: $pkgName, patch: { install: true } }) { extension { pkgName isInstalled } }
}`;
const UNINSTALL_EXTENSION = `mutation UninstallExtension($pkgName: String!) {
  updateExtension(input: { id: $pkgName, patch: { uninstall: true } }) { extension { pkgName isInstalled } }
}`;
const BROWSE = `mutation Browse($source: LongString!, $type: FetchSourceMangaType!, $page: Int!, $query: String) {
  fetchSourceManga(input: { source: $source, type: $type, page: $page, query: $query }) {
    hasNextPage
    mangas { ${TITLE_FIELDS} }
  }
}`;
const DETAILS = `mutation Details($id: Int!) {
  fetchMangaAndChapters(input: { id: $id, fetchManga: true, fetchChapters: true }) {
    manga { ${TITLE_FIELDS} }
    chapters { ${CHAPTER_FIELDS} }
  }
}`;
const PAGES = `mutation Pages($chapterId: Int!) {
  fetchChapterPages(input: { chapterId: $chapterId }) { pages }
}`;

/** Suwayomi before 2.3 keeps repositories in a settings list and refreshes a title in two calls. */
const LEGACY_REPOSITORIES = 'query Repositories { settings { extensionRepos } }';
const LEGACY_SET_REPOSITORIES = `mutation SetRepositories($repositories: [String!]!) {
  setSettings(input: { settings: { extensionRepos: $repositories } }) { settings { extensionRepos } }
}`;
const LEGACY_FETCH_EXTENSIONS = `mutation FetchExtensions {
  fetchExtensions(input: {}) {
    extensions {
      repo pkgName name lang isInstalled isNsfw
      source { nodes { id name lang supportsLatest isNsfw } }
    }
  }
}`;
const LEGACY_FETCH_TITLE = `mutation FetchTitle($id: Int!) {
  fetchManga(input: { id: $id }) { manga { ${TITLE_FIELDS} } }
}`;
const LEGACY_FETCH_CHAPTERS = `mutation FetchChapters($id: Int!) {
  fetchChapters(input: { mangaId: $id }) { chapters { ${CHAPTER_FIELDS} } }
}`;

/**
 * The only path from BookOrbit to a Suwayomi server, which runs the Mihon and Tachiyomi extensions.
 *
 * Every call goes to the configured server and nowhere else: a redirect is refused, and an image is
 * read only from Suwayomi's own page and thumbnail routes.
 */
@Injectable()
export class SuwayomiClient {
  private readonly logger = new Logger(SuwayomiClient.name);

  async addStore(target: SuwayomiTarget, indexUrl: string): Promise<void> {
    assertIndexUrl(indexUrl);
    await this.track(
      'manga.add_store',
      `repositoryHost="${sanitizeLogValue(new URL(indexUrl).host)}"`,
      () =>
        withLegacy(
          () => registerStore(target, indexUrl),
          () => registerLegacyStore(target, indexUrl),
        ),
      () => 'registered=true',
    );
  }

  /**
   * Refreshes the repository on Suwayomi and lists what it offers.
   *
   * Suwayomi files a repository under the address its index resolves to, not the one it was given,
   * and that can change when a repository moves. Registering is an upsert that answers with the
   * current address, so it is repeated here instead of guessing the rewrite.
   */
  async extensions(target: SuwayomiTarget, indexUrl: string): Promise<MangaExtension[]> {
    assertIndexUrl(indexUrl);
    return this.track(
      'manga.fetch_extensions',
      `repositoryHost="${sanitizeLogValue(new URL(indexUrl).host)}"`,
      () =>
        withLegacy(
          async () => {
            const storeUrl = await registerStore(target, indexUrl);
            return listExtensions(target, FETCH_EXTENSIONS, 'storeIndexUrl', storeUrl);
          },
          async () => {
            const repositoryUrl = await registerLegacyStore(target, indexUrl);
            return listExtensions(target, LEGACY_FETCH_EXTENSIONS, 'repo', repositoryUrl.slice(0, repositoryUrl.lastIndexOf('/') + 1));
          },
        ),
      (extensions) => `extensions=${extensions.length} installed=${extensions.filter((extension) => extension.installed).length}`,
    );
  }

  async install(target: SuwayomiTarget, pkgName: string): Promise<void> {
    if (!isPackageName(pkgName)) throw new BadRequestException('Extension package name is invalid');
    await this.track(
      'manga.install_extension',
      `pkgName=${pkgName}`,
      async () => {
        const payload = await call(target, INSTALL_EXTENSION, 'updateExtension', { pkgName }, INSTALL_TIMEOUT_MS);
        if (payload.extension === null) throw new NotFoundException('Extension not found on Suwayomi');
        if (!isRecord(payload.extension)) throw invalidResponse();
        if (payload.extension.isInstalled !== true) throw new BadGatewayException('Suwayomi did not install the extension');
      },
      () => 'installed=true',
    );
  }

  async uninstall(target: SuwayomiTarget, pkgName: string): Promise<void> {
    if (!isPackageName(pkgName)) throw new BadRequestException('Extension package name is invalid');
    await this.track(
      'manga.uninstall_extension',
      `pkgName=${pkgName}`,
      async () => {
        const payload = await call(target, UNINSTALL_EXTENSION, 'updateExtension', { pkgName }, INSTALL_TIMEOUT_MS);
        if (payload.extension === null) throw new NotFoundException('Extension not found on Suwayomi');
        if (!isRecord(payload.extension)) throw invalidResponse();
        if (payload.extension.isInstalled !== false) throw new BadGatewayException('Suwayomi did not remove the extension');
      },
      () => 'installed=false',
    );
  }

  async browse(target: SuwayomiTarget, sourceId: string, page: number, mode: SuwayomiBrowseMode, query?: string): Promise<SuwayomiBrowsePage> {
    if (!isSourceId(sourceId)) throw new BadRequestException('Source ID is invalid');
    if (!Number.isInteger(page) || page < 1 || page > MAX_BROWSE_PAGE) throw new BadRequestException('Page is invalid');
    if (!Object.hasOwn(BROWSE_TYPES, mode)) throw new BadRequestException('Browse mode is invalid');
    const search = mode === 'search' ? (query ?? '').trim() : null;
    if (search && search.length > MAX_QUERY_LENGTH) throw new BadRequestException('Search query is too long');

    const context = `sourceId=${sourceId} page=${page} mode=${mode}`;
    return this.track('manga.browse_source', context, async () => {
      const variables = { source: sourceId, type: BROWSE_TYPES[mode], page, query: search };
      const payload = await call(target, BROWSE, 'fetchSourceManga', variables, SOURCE_TIMEOUT_MS);
      if (!Array.isArray(payload.mangas)) throw invalidResponse();
      if (payload.mangas.length > MAX_BROWSE_TITLES) {
        this.logger.warn(
          `[manga.browse_source] [end] ${context} received=${payload.mangas.length} kept=${MAX_BROWSE_TITLES} - source page is over the title limit`,
        );
      }
      const items = payload.mangas
        .slice(0, MAX_BROWSE_TITLES)
        .map(parseTitle)
        .filter((title) => title !== null);
      return { items, hasNextPage: payload.hasNextPage === true };
    });
  }

  /** Refreshes the title from its source. Chapters come back oldest first. */
  async details(target: SuwayomiTarget, mangaId: number): Promise<SuwayomiDetails> {
    if (!isEntityId(mangaId)) throw new BadRequestException('Manga ID is invalid');
    return this.track('manga.fetch_details', `mangaId=${mangaId}`, () =>
      withLegacy(
        async () => {
          const payload = await call(target, DETAILS, 'fetchMangaAndChapters', { id: mangaId }, SOURCE_TIMEOUT_MS);
          return readDetails(payload.manga, payload.chapters);
        },
        async () => {
          const { manga } = await call(target, LEGACY_FETCH_TITLE, 'fetchManga', { id: mangaId }, SOURCE_TIMEOUT_MS);
          const { chapters } = await call(target, LEGACY_FETCH_CHAPTERS, 'fetchChapters', { id: mangaId }, SOURCE_TIMEOUT_MS);
          return readDetails(manga, chapters);
        },
      ),
    );
  }

  async thumbnail(target: SuwayomiTarget, mangaId: number): Promise<SuwayomiImage> {
    if (!isEntityId(mangaId)) throw new BadRequestException('Manga ID is invalid');
    return this.track('manga.fetch_thumbnail', `mangaId=${mangaId}`, () =>
      getImage(target, `/api/v1/manga/${mangaId}/thumbnail`, MAX_THUMBNAIL_BYTES),
    );
  }

  /**
   * The chapter's page paths in reading order, for `image`.
   *
   * A path names the chapter by its position in the list, not by its ID, so a later refresh that
   * adds or removes chapters can leave it pointing at a different chapter. Do not store the paths.
   */
  async pages(target: SuwayomiTarget, chapterId: number): Promise<string[]> {
    if (!isEntityId(chapterId)) throw new BadRequestException('Chapter ID is invalid');
    return this.track('manga.fetch_pages', `chapterId=${chapterId}`, async () => {
      const { pages } = await call(target, PAGES, 'fetchChapterPages', { chapterId }, SOURCE_TIMEOUT_MS);
      if (!Array.isArray(pages) || !pages.every(isPagePath)) throw invalidResponse();
      if (pages.length > MAX_PAGES) throw new BadGatewayException(`Suwayomi returned more than ${MAX_PAGES} pages`);
      return pages;
    });
  }

  async image(target: SuwayomiTarget, path: string): Promise<SuwayomiImage> {
    if (!isPagePath(path)) throw new BadRequestException('Page path is invalid');
    return this.track('manga.fetch_page', `path="${sanitizeLogValue(path)}"`, () => getImage(target, path, MAX_PAGE_BYTES));
  }

  /** Reads log only a failure; an operation that passes `outcome` logs its start and end too. */
  private async track<T>(event: string, context: string, operation: () => Promise<T>, outcome?: (result: T) => string): Promise<T> {
    const startedAt = Date.now();
    if (outcome) this.logger.log(`[${event}] [start] ${context} - Suwayomi request started`);
    try {
      const result = await operation();
      if (outcome)
        this.logger.log(`[${event}] [end] ${context} durationMs=${Date.now() - startedAt} ${outcome(result)} - Suwayomi request completed`);
      return result;
    } catch (error) {
      const errorClass = error instanceof Error ? error.constructor.name : 'UnknownError';
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(
        `[${event}] [fail] ${context} durationMs=${Date.now() - startedAt} errorClass=${errorClass} error="${sanitizeLogValue(message)}" - Suwayomi request failed`,
      );
      throw error;
    }
  }
}

async function call(
  target: SuwayomiTarget,
  document: string,
  field: string,
  variables: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  const data = await postGraphql(target, document, variables, timeoutMs);
  const payload = data[field];
  if (!isRecord(payload)) throw invalidResponse();
  return payload;
}

async function withLegacy<T>(current: () => Promise<T>, legacy: () => Promise<T>): Promise<T> {
  try {
    return await current();
  } catch (error) {
    if (error instanceof SuwayomiSchemaException) return legacy();
    throw error;
  }
}

/** The address Suwayomi filed the repository under, which its extensions carry. */
async function registerStore(target: SuwayomiTarget, indexUrl: string): Promise<string> {
  const { extensionStore } = await call(target, ADD_STORE, 'addExtensionStore', { indexUrl }, REPOSITORY_TIMEOUT_MS);
  if (!isRecord(extensionStore) || typeof extensionStore.indexUrl !== 'string' || !extensionStore.indexUrl) throw invalidResponse();
  return extensionStore.indexUrl;
}

async function registerLegacyStore(target: SuwayomiTarget, indexUrl: string): Promise<string> {
  // Older servers read the extension list directly, where current ones start from its descriptor.
  const listUrl = indexUrl.replace(/\/repo\.json$/, '/index.min.json');
  const { extensionRepos } = await call(target, LEGACY_REPOSITORIES, 'settings', {}, REPOSITORY_TIMEOUT_MS);
  if (!Array.isArray(extensionRepos) || !extensionRepos.every((repository) => typeof repository === 'string')) throw invalidResponse();
  if (!extensionRepos.includes(listUrl)) {
    await call(target, LEGACY_SET_REPOSITORIES, 'setSettings', { repositories: [...extensionRepos, listUrl] }, REPOSITORY_TIMEOUT_MS);
  }
  return listUrl;
}

async function listExtensions(
  target: SuwayomiTarget,
  document: string,
  repositoryField: 'storeIndexUrl' | 'repo',
  repositoryUrl: string,
): Promise<MangaExtension[]> {
  const { extensions } = await call(target, document, 'fetchExtensions', {}, REPOSITORY_TIMEOUT_MS);
  if (!Array.isArray(extensions)) throw invalidResponse();
  const offered = extensions.filter((extension) => isRecord(extension) && extension[repositoryField] === repositoryUrl);
  if (offered.length > MAX_EXTENSIONS) throw new BadGatewayException(`Suwayomi returned more than ${MAX_EXTENSIONS} extensions`);
  return offered
    .map(parseExtension)
    .filter((extension) => extension !== null)
    .sort((a, b) => a.name.localeCompare(b.name) || a.pkgName.localeCompare(b.pkgName));
}

function readDetails(manga: unknown, chapters: unknown): SuwayomiDetails {
  const title = parseTitle(manga);
  if (!title || !Array.isArray(chapters)) throw invalidResponse();
  if (chapters.length > MAX_CHAPTERS) throw new BadGatewayException(`Suwayomi returned more than ${MAX_CHAPTERS} chapters`);
  const parsed = chapters.map((value) => {
    const chapter = parseChapter(value);
    // Dropping it would leave a hole in the reading order that nobody could see.
    if (!chapter) throw invalidResponse();
    return chapter;
  });
  return { title, chapters: parsed.sort((a, b) => a.sourceOrder - b.sourceOrder || a.id - b.id) };
}

function isPagePath(value: unknown): value is string {
  return typeof value === 'string' && PAGE_PATH.test(value);
}

function assertIndexUrl(indexUrl: string): void {
  const url = URL.canParse(indexUrl) ? new URL(indexUrl) : null;
  const usable = url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  if (!usable || indexUrl.length > MAX_INDEX_URL_LENGTH) throw new BadRequestException('Repository URL is invalid');
}
