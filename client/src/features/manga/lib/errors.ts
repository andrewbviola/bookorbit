import { i18n } from '@/i18n'
import { ApiError } from '@/lib/api-json'

/** The cases a reader can do something different about; anything else is just a failure to retry. */
export type MangaErrorKind = 'restricted' | 'missing' | 'busy' | 'unavailable' | 'failed'

export function mangaErrorKind(reason: unknown): MangaErrorKind {
  if (!(reason instanceof ApiError)) return 'failed'
  if (reason.status === 403) return 'restricted'
  if (reason.status === 404) return 'missing'
  if (reason.status === 429) return 'busy'
  return reason.status === 502 || reason.status === 503 || reason.status === 504 ? 'unavailable' : 'failed'
}

const READER_MESSAGES: Record<Exclude<MangaErrorKind, 'failed'>, string> = {
  restricted: 'mangaCatalog.errors.restricted',
  missing: 'mangaCatalog.errors.missing',
  busy: 'mangaCatalog.errors.busy',
  unavailable: 'mangaCatalog.errors.unavailable',
}

/** What a reader is told. The server's untranslated text never reaches this page. */
export function readerErrorText(reason: unknown, fallbackKey: string): string {
  if (reason instanceof ApiError && reason.errorCode && i18n.global.te(`errors.codes.${reason.errorCode}`)) return reason.message
  const kind = mangaErrorKind(reason)
  return i18n.global.t(kind === 'failed' ? fallbackKey : READER_MESSAGES[kind])
}

/**
 * What an administrator is told. Suwayomi, the network and the repository each fail in their own
 * words, and those words are what the person setting this up needs, so they follow the headline.
 */
export function adminErrorText(reason: unknown, fallbackKey: string): string {
  const { t, te } = i18n.global
  if (!(reason instanceof ApiError)) return t(fallbackKey)
  if (reason.errorCode && te(`errors.codes.${reason.errorCode}`)) return reason.message
  return reason.serverMessage ? t('mangaRepositories.errors.withDetail', { summary: t(fallbackKey), detail: reason.serverMessage }) : t(fallbackKey)
}
