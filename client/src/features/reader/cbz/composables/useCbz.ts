import { onScopeDispose, ref, shallowRef } from 'vue'
import type { BookDetail, ComicPageCountResponse, MangaReaderChapter } from '@bookorbit/types'
import { api } from '@/lib/api'
import { primarySeriesMembership } from '@/features/series/lib/series-membership'

interface PrefetchedChapter {
  chapterId: number
  request: AbortController
  chapter: Promise<MangaReaderChapter>
}

export function useCbz(fileId: number, bookId: number, source: 'cbz' | 'djvu' = 'cbz') {
  const pageCount = ref(0)
  const bookTitle = ref('')
  const seriesId = ref<number | null>(null)
  /** An issue of a magazine, whose next issue may be a PDF where this one is a CBZ. */
  const isIssue = ref(false)
  const loading = ref(true)
  const error = ref<string | null>(null)
  /** The open chapter of a manga, whose pages are the only ones counted; null for a file on disk. */
  const manga = shallowRef<MangaReaderChapter | null>(null)
  const chapterLoading = ref(false)

  const pagesPath = `/api/v1/${source}/files/${fileId}/pages`

  let controller: AbortController | null = null
  let chapterRequest: AbortController | null = null
  let prefetched: PrefetchedChapter | null = null
  let disposed = false
  onScopeDispose(() => {
    disposed = true
    controller?.abort()
    cancelChapterLoad()
    dropPrefetched()
  })

  function chapterPageUrl(chapterId: number, n: number): string {
    return `${pagesPath}/${n}?chapterId=${chapterId}`
  }

  function pageUrl(n: number): string {
    if (manga.value) return chapterPageUrl(manga.value.id, n)
    return `${pagesPath}/${n}${source === 'djvu' ? '?size=2560' : ''}`
  }

  // DjVu pages are rendered on the server, so a thumbnail asks for its smallest render.
  function thumbnailUrl(n: number): string {
    if (manga.value) return chapterPageUrl(manga.value.id, n)
    return `${pagesPath}/${n}${source === 'djvu' ? '?size=1280' : ''}`
  }

  async function fetchPages(chapterId: number | null, signal: AbortSignal): Promise<ComicPageCountResponse> {
    const mode = source === 'djvu' ? '' : `?mode=chapter${chapterId === null ? '' : `&chapterId=${chapterId}`}`
    const res = await api(`${pagesPath}${mode}`, { signal })
    if (!res.ok) throw new Error('Reader request failed')
    const data = (await res.json()) as ComicPageCountResponse
    if (!Number.isInteger(data.pageCount) || data.pageCount < 1) throw new Error('Invalid page count')
    return data
  }

  async function fetchChapter(chapterId: number, signal: AbortSignal): Promise<MangaReaderChapter> {
    const { manga: chapter } = await fetchPages(chapterId, signal)
    if (chapter?.id !== chapterId) throw new Error('Another chapter was returned')
    return chapter
  }

  /** Opens the book, at the given chapter or else at the one the server has the reader in. */
  async function load(chapterId: number | null = null): Promise<void> {
    controller?.abort()
    cancelChapterLoad()
    const request = new AbortController()
    controller = request
    loading.value = true
    error.value = null
    try {
      // The book detail only supplies the title and series; the pages open without it.
      const [pagesData, bookRes] = await Promise.all([
        fetchPages(chapterId, request.signal),
        api(`/api/v1/books/${bookId}`, { signal: request.signal }).catch(() => null),
      ])
      const bookData = bookRes?.ok ? await (bookRes.json() as Promise<BookDetail>).catch(() => null) : null
      if (disposed || controller !== request) return
      pageCount.value = pagesData.pageCount
      manga.value = pagesData.manga ?? null
      bookTitle.value = bookData?.title || bookData?.files?.find((file) => file.id === fileId)?.filename?.replace(/\.[^.]+$/, '') || ''
      const primary = primarySeriesMembership(bookData)
      seriesId.value = primary?.seriesId ?? bookData?.seriesId ?? null
      isIssue.value = primary?.kind === 'periodical'
    } catch {
      if (!disposed && controller === request && !request.signal.aborted) error.value = 'reader.pageImages.loadFailed'
    } finally {
      if (!disposed && controller === request) loading.value = false
    }
  }

  /**
   * Fetches another chapter without showing it, so the open one stays readable until the caller can
   * swap the page and the chapter in one step. Null when a newer request or a page turn replaced it.
   */
  async function loadChapter(chapterId: number): Promise<MangaReaderChapter | null> {
    cancelChapterLoad()
    if (disposed) return null
    const request = new AbortController()
    chapterRequest = request
    chapterLoading.value = true
    try {
      const ahead = prefetched?.chapterId === chapterId ? prefetched.chapter.catch(() => null) : null
      const chapter = (await ahead) ?? (chapterRequest === request ? await fetchChapter(chapterId, request.signal) : null)
      return chapterRequest === request ? chapter : null
    } catch (cause) {
      if (chapterRequest !== request) return null
      throw cause
    } finally {
      if (chapterRequest === request) cancelChapterLoad()
    }
  }

  function cancelChapterLoad() {
    chapterRequest?.abort()
    chapterRequest = null
    chapterLoading.value = false
  }

  function showChapter(chapter: MangaReaderChapter) {
    manga.value = chapter
    pageCount.value = chapter.pageCount
    dropPrefetched()
  }

  function dropPrefetched() {
    prefetched?.request.abort()
    prefetched = null
  }

  /**
   * Readies the chapter the reader is about to turn to, which the server may have to ask a remote
   * source for. A failure is silent: opening the chapter asks again and reports it.
   */
  function prefetchChapter(chapterId: number) {
    if (disposed || prefetched?.chapterId === chapterId) return
    dropPrefetched()
    const request = new AbortController()
    const entry: PrefetchedChapter = { chapterId, request, chapter: fetchChapter(chapterId, request.signal) }
    prefetched = entry
    entry.chapter.then(
      () => {
        if (prefetched === entry) new Image().src = chapterPageUrl(chapterId, 0)
      },
      () => {
        if (prefetched === entry) prefetched = null
      },
    )
  }

  return {
    pageCount,
    bookTitle,
    seriesId,
    isIssue,
    loading,
    error,
    manga,
    chapterLoading,
    pageUrl,
    thumbnailUrl,
    load,
    loadChapter,
    cancelChapterLoad,
    showChapter,
    prefetchChapter,
  }
}
