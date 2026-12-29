import type { CreateMangaRepository, MangaRepositoryAdmin, UpdateMangaRepository } from '@bookorbit/types'

export const MANGA_REPOSITORY_NAME_MAX = 100
export const MANGA_REPOSITORY_LIBRARY_NAME_MAX = 100
export const MANGA_REPOSITORY_URL_MAX = 2048
export const MANGA_REPOSITORY_AUTHORIZATION_MAX = 2048

export interface RepositoryDraft {
  name: string
  baseUrl: string
  indexUrl: string
  authorization: string
  /** Only while editing a repository that has a header saved. */
  removeAuthorization: boolean
  allowPrivateAddress: boolean
  enabled: boolean
  adminOnly: boolean
  libraryName: string
  hideFromRecents: boolean
}

export type RepositoryField = 'name' | 'baseUrl' | 'indexUrl' | 'authorization'
export type RepositoryFieldError = 'nameRequired' | 'urlRequired' | 'urlInvalid' | 'urlParts' | 'indexHttps' | 'headerCharacters'

export function emptyRepositoryDraft(): RepositoryDraft {
  return {
    name: '',
    baseUrl: '',
    indexUrl: '',
    authorization: '',
    removeAuthorization: false,
    allowPrivateAddress: false,
    enabled: true,
    adminOnly: false,
    libraryName: '',
    hideFromRecents: false,
  }
}

export function repositoryDraft(repository: MangaRepositoryAdmin): RepositoryDraft {
  return {
    name: repository.name,
    baseUrl: repository.baseUrl,
    indexUrl: repository.indexUrl,
    authorization: '',
    removeAuthorization: false,
    allowPrivateAddress: repository.allowPrivateAddress,
    enabled: repository.enabled,
    adminOnly: repository.adminOnly ?? false,
    libraryName: repository.libraryName ?? '',
    hideFromRecents: repository.hideFromRecents ?? false,
  }
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function urlError(value: string, httpsOnly: boolean): RepositoryFieldError | null {
  const trimmed = value.trim()
  if (!trimmed) return 'urlRequired'
  const url = parseUrl(trimmed)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return 'urlInvalid'
  if (httpsOnly && url.protocol !== 'https:') return 'indexHttps'
  // A bare "?" or "#" parses to an empty query or fragment, and the server refuses those too.
  return url.username || url.password || /[?#]/.test(trimmed) ? 'urlParts' : null
}

/** Addresses are fixed once connected, so only a new repository has them checked. */
export function validateRepository(draft: RepositoryDraft, isNew: boolean): Partial<Record<RepositoryField, RepositoryFieldError>> {
  const errors: Partial<Record<RepositoryField, RepositoryFieldError>> = {}
  if (!draft.name.trim()) errors.name = 'nameRequired'
  if (!/^[\x20-\x7e]*$/.test(draft.authorization.trim())) errors.authorization = 'headerCharacters'
  if (!isNew) return errors
  const base = urlError(draft.baseUrl, false)
  const index = urlError(draft.indexUrl, true)
  if (base) errors.baseUrl = base
  if (index) errors.indexUrl = index
  return errors
}

const PRIVATE_IPV4 = /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./
const PRIVATE_IPV6 = /^\[(?:::1?\]|f[cd]|fe[89ab])/i
const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|lan|internal|home\.arpa)$/i

/** A hint for the form only: the server decides what is private from what the name resolves to. */
export function looksPrivate(value: string): boolean {
  const host = parseUrl(value.trim())?.hostname
  if (!host) return false
  if (host.startsWith('[')) return PRIVATE_IPV6.test(host)
  // A name without a dot is a container or a machine on this network.
  return PRIVATE_IPV4.test(host) || PRIVATE_NAME.test(host) || !host.includes('.')
}

export function createPayload(draft: RepositoryDraft): CreateMangaRepository {
  const authorization = draft.authorization.trim()
  const libraryName = draft.libraryName.trim()
  return {
    name: draft.name.trim(),
    baseUrl: draft.baseUrl.trim(),
    indexUrl: draft.indexUrl.trim(),
    allowPrivateAddress: draft.allowPrivateAddress,
    enabled: draft.enabled,
    ...(draft.adminOnly ? { adminOnly: true } : {}),
    ...(libraryName ? { libraryName, ...(draft.hideFromRecents ? { hideFromRecents: true } : {}) } : {}),
    ...(authorization ? { authorization } : {}),
  }
}

/** Only what changed, so an edit to the name never re-sends the saved header or its settings. */
export function updatePayload(draft: RepositoryDraft, repository: MangaRepositoryAdmin): UpdateMangaRepository {
  const name = draft.name.trim()
  const authorization = draft.authorization.trim()
  const libraryName = draft.libraryName.trim() || null
  const hideFromRecents = libraryName ? draft.hideFromRecents : false
  return {
    ...(name !== repository.name ? { name } : {}),
    ...(draft.enabled !== repository.enabled ? { enabled: draft.enabled } : {}),
    ...(draft.adminOnly !== (repository.adminOnly ?? false) ? { adminOnly: draft.adminOnly } : {}),
    ...(libraryName !== (repository.libraryName ?? null) ? { libraryName } : {}),
    ...(hideFromRecents !== (repository.hideFromRecents ?? false) ? { hideFromRecents } : {}),
    ...(draft.allowPrivateAddress !== repository.allowPrivateAddress ? { allowPrivateAddress: draft.allowPrivateAddress } : {}),
    ...(authorization ? { authorization } : draft.removeAuthorization ? { authorization: '' } : {}),
  }
}
