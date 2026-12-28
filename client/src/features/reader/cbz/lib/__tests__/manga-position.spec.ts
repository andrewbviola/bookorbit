import { describe, expect, it } from 'vitest'
import type { MangaReaderChapter } from '@bookorbit/types'
import {
  formatMangaCfi,
  mangaChapterLabel,
  mangaPageNumber,
  mangaPercentage,
  parseMangaCfi,
  parsePositiveIntQuery,
  savedPageInChapter,
} from '../manga-position'

function chapter(overrides: Partial<MangaReaderChapter> = {}): MangaReaderChapter {
  return {
    id: 7,
    ordinal: 1,
    name: 'Chapter 2',
    number: 2,
    scanlator: null,
    pageCount: 20,
    chapterCount: 4,
    previousChapterId: 6,
    nextChapterId: 8,
    startPage: 30,
    ...overrides,
  }
}

describe('manga position', () => {
  it('round-trips a chapter and page, and rejects anything else', () => {
    expect(parseMangaCfi(formatMangaCfi({ chapterId: 7, page: 12 }))).toEqual({ chapterId: 7, page: 12 })
    for (const cfi of [null, '', 'epubcfi(/6/2)', 'manga:7', 'manga:0:1', 'manga:7:0', 'manga:7:1:2', 'manga:7:x']) {
      expect(parseMangaCfi(cfi)).toBeNull()
    }
  })

  it('reads only whole positive numbers from a query', () => {
    expect(parsePositiveIntQuery('42')).toBe(42)
    expect(parsePositiveIntQuery(['42', '9'])).toBe(42)
    for (const value of ['0', '-1', '1.5', '12abc', '', undefined, null, 42]) expect(parsePositiveIntQuery(value)).toBeNull()
  })

  it('measures progress over the whole series', () => {
    expect(mangaPercentage(chapter(), 10)).toBe(37.5)
    expect(mangaPercentage(chapter({ ordinal: 0, previousChapterId: null }), 1)).toBeCloseTo(1.25)
  })

  it('stays below the read threshold until the last page of the last chapter', () => {
    const last = chapter({ ordinal: 199, chapterCount: 200, nextChapterId: null })
    expect(mangaPercentage(chapter({ ordinal: 198, chapterCount: 200 }), 20)).toBeLessThan(98)
    expect(mangaPercentage(last, 19)).toBeLessThan(98)
    expect(mangaPercentage(last, 20)).toBe(100)
  })

  it('counts pages from the start of the series only once that is known', () => {
    expect(mangaPageNumber(chapter(), 5)).toBe(35)
    expect(mangaPageNumber(chapter({ startPage: null }), 5)).toBe(5)
  })

  it.each([
    ['the exact page', { cfi: 'manga:7:12', pageNumber: 999 }, 11],
    ['a page past a chapter that got shorter', { cfi: 'manga:7:50', pageNumber: null }, 19],
    ['another chapter', { cfi: 'manga:6:12', pageNumber: 42 }, 0],
    ['only a page number', { cfi: null, pageNumber: 42 }, 11],
    ['a page number outside this chapter', { cfi: null, pageNumber: 12 }, 0],
    ['nothing', { cfi: null, pageNumber: null }, 0],
  ])('resumes from %s', (_, saved, page) => {
    expect(savedPageInChapter(chapter(), saved)).toBe(page)
  })

  it('cannot place a page number while the chapter has no known start', () => {
    expect(savedPageInChapter(chapter({ startPage: null }), { cfi: null, pageNumber: 5 })).toBe(0)
  })

  it('names a chapter by its number, or its place when the source has none', () => {
    const t = (key: string, values?: Record<string, unknown>) => `${key}:${values?.number}`
    expect(mangaChapterLabel(t, chapter())).toBe('Chapter 2')
    expect(mangaChapterLabel(t, chapter({ name: ' ', number: 10.5 }))).toBe('reader.cbz.chapters.numbered:10.5')
    expect(mangaChapterLabel(t, chapter({ name: '', number: -1 }))).toBe('reader.cbz.chapters.numbered:2')
  })
})
