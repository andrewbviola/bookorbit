import type { MangaChapter, MangaReaderChapter } from '@bookorbit/types'

/** A saved percentage of 98 or more marks a book read, which only the end of the last chapter may do. */
const MAX_UNFINISHED_PERCENTAGE = 97.9

const MANGA_CFI_PATTERN = /^manga:([1-9]\d*):([1-9]\d*)$/

export interface MangaPosition {
  chapterId: number
  /** One-based page within the chapter. */
  page: number
}

export interface SavedMangaPosition {
  cfi: string | null
  pageNumber: number | null
}

export function formatMangaCfi({ chapterId, page }: MangaPosition): string {
  return `manga:${chapterId}:${page}`
}

export function parseMangaCfi(cfi: string | null | undefined): MangaPosition | null {
  const match = MANGA_CFI_PATTERN.exec(cfi ?? '')
  if (!match) return null
  const position = { chapterId: Number(match[1]), page: Number(match[2]) }
  return Number.isSafeInteger(position.chapterId) && Number.isSafeInteger(position.page) ? position : null
}

/** A positive whole number from a route query, or null for anything else, including `12abc`. */
export function parsePositiveIntQuery(value: unknown): number | null {
  const text = Array.isArray(value) ? value[0] : value
  if (typeof text !== 'string' || !/^[1-9]\d*$/.test(text)) return null
  const parsed = Number(text)
  return Number.isSafeInteger(parsed) ? parsed : null
}

/** How far through the whole series the given one-based page of a chapter is. */
export function mangaPercentage(chapter: MangaReaderChapter, page: number): number {
  const lastPage = Math.max(1, chapter.pageCount)
  const localPage = Math.min(Math.max(page, 0), lastPage)
  if (chapter.nextChapterId === null && localPage === lastPage) return 100
  const percentage = ((chapter.ordinal + localPage / lastPage) / Math.max(1, chapter.chapterCount)) * 100
  return Math.min(Math.max(percentage, 0), MAX_UNFINISHED_PERCENTAGE)
}

/** The page number saved for the book, counted from the start of the series once that is known. */
export function mangaPageNumber(chapter: MangaReaderChapter, page: number): number {
  return (chapter.startPage ?? 0) + page
}

/**
 * The zero-based page of this chapter a saved position points at. A position in another chapter
 * says nothing about this one, so it opens at its first page.
 */
export function savedPageInChapter(chapter: MangaReaderChapter, saved: SavedMangaPosition): number {
  const position = parseMangaCfi(saved.cfi)
  if (position) return position.chapterId === chapter.id ? Math.min(position.page, chapter.pageCount) - 1 : 0
  if (saved.pageNumber === null || chapter.startPage === null) return 0
  const page = saved.pageNumber - chapter.startPage
  return page >= 1 && page <= chapter.pageCount ? page - 1 : 0
}

type Translate = (key: string, values?: Record<string, unknown>) => string

export function mangaChapterLabel(t: Translate, chapter: MangaChapter): string {
  const name = chapter.name.trim()
  if (name) return name
  return t('reader.cbz.chapters.numbered', { number: chapter.number >= 0 ? chapter.number : chapter.ordinal + 1 })
}
