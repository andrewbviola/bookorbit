import type { MangaTitle } from '@bookorbit/types'
import { formatList } from '@/i18n/formatters'

const STATUS_KEYS: Record<string, string> = {
  ONGOING: 'mangaCatalog.status.ongoing',
  COMPLETED: 'mangaCatalog.status.completed',
  LICENSED: 'mangaCatalog.status.licensed',
  PUBLISHING_FINISHED: 'mangaCatalog.status.publishingFinished',
  CANCELLED: 'mangaCatalog.status.cancelled',
  ON_HIATUS: 'mangaCatalog.status.onHiatus',
}

/** Null when the source does not say, so the page leaves the fact out instead of printing "unknown". */
export function mangaStatusKey(status: string): string | null {
  return STATUS_KEYS[status.trim().toUpperCase()] ?? null
}

/** Writer and artist are often the same person, named twice. */
export function mangaCreators(title: Pick<MangaTitle, 'author' | 'artist'>): string {
  const names = [title.author, title.artist].map((name) => name?.trim() ?? '').filter(Boolean)
  return formatList(names.filter((name, index) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index))
}
