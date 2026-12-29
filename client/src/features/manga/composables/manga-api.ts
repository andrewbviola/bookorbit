import type {
  AddMangaTitleOptions,
  CreateMangaRepository,
  MangaBook,
  MangaBrowseMode,
  MangaBrowsePage,
  MangaDownloadStatus,
  MangaExtensionPage,
  MangaRefreshResult,
  MangaRepositoryAdmin,
  MangaRepositoryInfo,
  MangaTitleDetail,
  UpdateMangaExtensionSettings,
  UpdateMangaRepository,
} from '@bookorbit/types'
import { apiJson, apiSend, jsonBody } from '@/lib/api-json'

const BASE = '/api/v1/manga'
const ADMIN = `${BASE}/admin/repositories`

export interface MangaSourceRef {
  repositoryId: number
  sourceId: string
}

export interface MangaListRequest extends MangaSourceRef {
  mode: MangaBrowseMode
  search: string
  page: number
}

function titlesPath({ repositoryId, sourceId }: MangaSourceRef): string {
  return `${BASE}/repositories/${repositoryId}/sources/${encodeURIComponent(sourceId)}/titles`
}

export function fetchMangaRepositories(): Promise<MangaRepositoryInfo[]> {
  return apiJson(`${BASE}/repositories`, undefined, 'mangaCatalog.errors.sources')
}

export function fetchMangaTitles(request: MangaListRequest, signal: AbortSignal): Promise<MangaBrowsePage> {
  const query = new URLSearchParams({ mode: request.mode, page: String(request.page) })
  if (request.mode === 'search') query.set('q', request.search)
  return apiJson(`${titlesPath(request)}?${query}`, { signal }, 'mangaCatalog.errors.titles')
}

export function fetchMangaTitle(source: MangaSourceRef, titleId: number, signal: AbortSignal): Promise<MangaTitleDetail> {
  return apiJson(`${titlesPath(source)}/${titleId}`, { signal }, 'mangaCatalog.errors.title')
}

export function addMangaTitle(source: MangaSourceRef, titleId: number, options?: AddMangaTitleOptions): Promise<MangaBook> {
  const init = options ? jsonBody('POST', options) : { method: 'POST' }
  return apiJson(`${titlesPath(source)}/${titleId}/add`, init, 'mangaCatalog.errors.add')
}

export function mangaCoverUrl(source: MangaSourceRef, title: { id: number; hasCover: boolean }): string | null {
  return title.hasCover ? `${titlesPath(source)}/${title.id}/cover` : null
}

export function fetchRepositoryAdmins(): Promise<MangaRepositoryAdmin[]> {
  return apiJson(ADMIN, undefined, 'mangaRepositories.errors.load')
}

export function createRepository(payload: CreateMangaRepository): Promise<MangaRepositoryAdmin> {
  return apiJson(ADMIN, jsonBody('POST', payload), 'mangaRepositories.errors.connect')
}

export function updateRepository(id: number, payload: UpdateMangaRepository): Promise<MangaRepositoryAdmin> {
  return apiJson(`${ADMIN}/${id}`, jsonBody('PATCH', payload), 'mangaRepositories.errors.save')
}

export function deleteRepository(id: number): Promise<void> {
  return apiSend(`${ADMIN}/${id}`, { method: 'DELETE' }, 'mangaRepositories.errors.disconnect')
}

export function refreshRepository(id: number): Promise<MangaRepositoryAdmin> {
  return apiJson(`${ADMIN}/${id}/refresh`, { method: 'POST' }, 'mangaRepositories.errors.refresh')
}

export function installExtension(id: number, pkgName: string): Promise<MangaRepositoryAdmin> {
  return apiJson(`${ADMIN}/${id}/install`, jsonBody('POST', { pkgName }), 'mangaRepositories.errors.install')
}

export function uninstallExtension(id: number, pkgName: string): Promise<MangaRepositoryAdmin> {
  return apiJson(`${ADMIN}/${id}/uninstall`, jsonBody('POST', { pkgName }), 'mangaRepositories.errors.uninstall')
}

export function updateExtensionSettings(id: number, payload: UpdateMangaExtensionSettings): Promise<MangaRepositoryAdmin> {
  return apiJson(`${ADMIN}/${id}/extensions`, jsonBody('PATCH', payload), 'mangaRepositories.errors.extensionSettings')
}

export function fetchExtensions(
  id: number,
  request: { page: number; limit: number; search: string },
  signal: AbortSignal,
): Promise<MangaExtensionPage> {
  const query = new URLSearchParams({ page: String(request.page), limit: String(request.limit) })
  if (request.search) query.set('q', request.search)
  return apiJson(`${ADMIN}/${id}/extensions?${query}`, { signal }, 'mangaRepositories.errors.extensions')
}

export function refreshMangaBook(bookId: number): Promise<MangaRefreshResult> {
  return apiJson(`${BASE}/books/${bookId}/refresh`, { method: 'POST' }, 'mangaBook.refreshFailed')
}

export function removeMangaBook(bookId: number, scope?: 'book' | 'series'): Promise<void> {
  const suffix = scope === 'series' ? '?scope=series' : ''
  return apiSend(`${BASE}/books/${bookId}${suffix}`, { method: 'DELETE' }, 'mangaBook.removeFailed')
}

export function fetchMangaDownload(bookId: number): Promise<MangaDownloadStatus> {
  return apiJson(`${BASE}/books/${bookId}/download`, undefined, 'mangaBook.downloadFailed')
}

export function startMangaDownload(bookId: number): Promise<MangaDownloadStatus> {
  return apiJson(`${BASE}/books/${bookId}/download`, { method: 'POST' }, 'mangaBook.downloadFailed')
}

export function cancelMangaDownload(bookId: number): Promise<MangaDownloadStatus> {
  return apiJson(`${BASE}/books/${bookId}/download`, { method: 'DELETE' }, 'mangaBook.downloadCancelFailed')
}
