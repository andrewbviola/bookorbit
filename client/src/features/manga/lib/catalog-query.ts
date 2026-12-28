import type { LocationQuery, LocationQueryRaw } from 'vue-router'
import type { MangaBrowseMode } from '@bookorbit/types'

export const MANGA_SEARCH_MAX_LENGTH = 200

/** What the address says the catalog shows. Search is on exactly while there is text to search for. */
export interface CatalogQuery {
  repositoryId: number | null
  /** Kept as text: source ids are 64-bit and lose digits as a number. */
  sourceId: string | null
  mode: MangaBrowseMode
  search: string
  page: number
  titleId: number | null
}

function text(value: LocationQuery[string] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() ?? ''
}

function positiveInteger(value: LocationQuery[string] | undefined): number | null {
  const parsed = Number(text(value))
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

export function parseCatalogQuery(query: LocationQuery): CatalogQuery {
  const sourceId = text(query.source)
  const search = text(query.q).slice(0, MANGA_SEARCH_MAX_LENGTH)
  return {
    repositoryId: positiveInteger(query.repository),
    sourceId: /^-?\d+$/.test(sourceId) ? sourceId : null,
    mode: search ? 'search' : text(query.mode) === 'latest' ? 'latest' : 'popular',
    search,
    page: positiveInteger(query.page) ?? 1,
    titleId: positiveInteger(query.title),
  }
}

/** Defaults stay out of the address, so a plain link to a source is short. */
export function catalogLocation(state: CatalogQuery): LocationQueryRaw {
  if (state.repositoryId === null || state.sourceId === null) return {}
  return {
    repository: String(state.repositoryId),
    source: state.sourceId,
    ...(state.search ? { q: state.search } : state.mode === 'latest' ? { mode: 'latest' } : {}),
    ...(state.page > 1 ? { page: String(state.page) } : {}),
    ...(state.titleId !== null ? { title: String(state.titleId) } : {}),
  }
}
