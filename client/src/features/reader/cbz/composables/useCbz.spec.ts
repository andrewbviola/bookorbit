import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api'
import { useCbz } from './useCbz'

vi.mock('@/lib/api', () => ({ api: vi.fn<typeof api>() }))

describe('page image document loading', () => {
  const scopes: ReturnType<typeof effectScope>[] = []
  beforeEach(() => vi.resetAllMocks())
  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop()
  })

  function reader(source: 'djvu' | 'cbz' = 'djvu') {
    const scope = effectScope()
    scopes.push(scope)
    return scope.run(() => useCbz(22, 11, source))!
  }

  it('uses DjVu routes and loads title and primary series', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(new Response(JSON.stringify({ pageCount: 2 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Scanned book', seriesMemberships: [{ displayOrder: 1, seriesId: 9 }] })))
    const document = reader()
    await document.load()
    expect(document.loading.value).toBe(false)
    expect(document.error.value).toBeNull()
    expect(document.pageCount.value).toBe(2)
    expect(document.bookTitle.value).toBe('Scanned book')
    expect(document.seriesId.value).toBe(9)
    expect(document.pageUrl(1)).toBe('/api/v1/djvu/files/22/pages/1?size=2560')
    expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/api/v1/djvu/files/22/pages')
  })

  it('opens the pages when only the book detail request fails', async () => {
    vi.mocked(api)
      .mockResolvedValueOnce(new Response(JSON.stringify({ pageCount: 4 })))
      .mockResolvedValueOnce(new Response('', { status: 500 }))
    const document = reader('cbz')
    await document.load()
    expect(document.error.value).toBeNull()
    expect(document.pageCount.value).toBe(4)
    expect(document.bookTitle.value).toBe('')
    expect(document.seriesId.value).toBeNull()
  })

  it('keeps existing comic routes', () => {
    expect(reader('cbz').pageUrl(0)).toBe('/api/v1/cbz/files/22/pages/0')
  })

  describe('manga chapters', () => {
    const chapter = (id: number, pageCount = 20) => ({
      id,
      ordinal: id - 1,
      name: `Chapter ${id}`,
      number: id,
      scanlator: null,
      pageCount,
      chapterCount: 9,
      previousChapterId: id > 1 ? id - 1 : null,
      nextChapterId: id + 1,
      startPage: null,
    })
    const chapterResponse = (id: number, pageCount?: number) => {
      const manga = chapter(id, pageCount)
      return new Response(JSON.stringify({ pageCount: manga.pageCount, manga }))
    }

    async function openManga() {
      vi.mocked(api)
        .mockResolvedValueOnce(chapterResponse(3))
        .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Manga' })))
      const document = reader('cbz')
      await document.load(3)
      vi.mocked(api).mockReset()
      return document
    }

    it('asks for one chapter and addresses its pages by chapter', async () => {
      vi.mocked(api).mockResolvedValueOnce(chapterResponse(3)).mockResolvedValueOnce(new Response('{}'))
      const document = reader('cbz')
      await document.load(3)
      expect(vi.mocked(api).mock.calls[0]?.[0]).toBe('/api/v1/cbz/files/22/pages?mode=chapter&chapterId=3')
      expect(document.manga.value?.id).toBe(3)
      expect(document.pageUrl(4)).toBe('/api/v1/cbz/files/22/pages/4?chapterId=3')
      expect(document.thumbnailUrl(4)).toBe('/api/v1/cbz/files/22/pages/4?chapterId=3')
    })

    it('leaves the open chapter alone until the fetched one is shown', async () => {
      const document = await openManga()
      vi.mocked(api).mockResolvedValueOnce(chapterResponse(4, 7))
      const next = await document.loadChapter(4)
      expect(document.manga.value?.id).toBe(3)
      expect(document.pageCount.value).toBe(20)
      document.showChapter(next!)
      expect(document.manga.value?.id).toBe(4)
      expect(document.pageCount.value).toBe(7)
    })

    it('gives a replaced or cancelled chapter request no result', async () => {
      const document = await openManga()
      const answers: Array<(response: Response) => void> = []
      vi.mocked(api).mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
      const replaced = document.loadChapter(4)
      await vi.waitFor(() => expect(answers).toHaveLength(1))
      const cancelled = document.loadChapter(5)
      await vi.waitFor(() => expect(answers).toHaveLength(2))
      document.cancelChapterLoad()
      answers[0]!(chapterResponse(4))
      answers[1]!(new Response('', { status: 500 }))
      expect(await replaced).toBeNull()
      expect(await cancelled).toBeNull()
      expect(document.chapterLoading.value).toBe(false)
    })

    it('rejects a failed request or an answer for another chapter', async () => {
      const document = await openManga()
      vi.mocked(api)
        .mockResolvedValueOnce(new Response('', { status: 502 }))
        .mockResolvedValueOnce(chapterResponse(9))
      await expect(document.loadChapter(4)).rejects.toThrow('Reader request failed')
      await expect(document.loadChapter(4)).rejects.toThrow('Another chapter was returned')
      expect(document.chapterLoading.value).toBe(false)
      expect(document.manga.value?.id).toBe(3)
    })

    it('opens a prefetched chapter without asking again, but asks again after a failed prefetch', async () => {
      const document = await openManga()
      vi.mocked(api).mockResolvedValueOnce(chapterResponse(4))
      document.prefetchChapter(4)
      document.prefetchChapter(4)
      expect((await document.loadChapter(4))?.id).toBe(4)
      expect(api).toHaveBeenCalledOnce()

      vi.mocked(api).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(chapterResponse(5))
      document.prefetchChapter(5)
      expect((await document.loadChapter(5))?.id).toBe(5)
    })
  })

  it('exposes a translated error key and allows retry after failed requests', async () => {
    vi.mocked(api).mockRejectedValue(new Error('offline'))
    const document = reader()
    await document.load()
    expect(document.loading.value).toBe(false)
    expect(document.error.value).toBe('reader.pageImages.loadFailed')
    vi.mocked(api)
      .mockResolvedValueOnce(new Response(JSON.stringify({ pageCount: 3 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ title: 'Restored book' })))
    await document.load()
    expect(document.error.value).toBeNull()
    expect(document.pageCount.value).toBe(3)
  })

  it('aborts outstanding requests when disposed and ignores late responses', async () => {
    const releases: Array<(value: Response) => void> = []
    vi.mocked(api).mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(resolve)
        }),
    )
    const document = reader()
    const loading = document.load()
    const firstSignal = vi.mocked(api).mock.calls[0]?.[1]?.signal
    scopes[0]!.stop()
    expect(firstSignal?.aborted).toBe(true)
    releases[0]!(new Response(JSON.stringify({ pageCount: 2 })))
    releases[1]!(new Response(JSON.stringify({ title: 'late' })))
    await loading
    expect(document.bookTitle.value).toBe('')
    expect(document.pageCount.value).toBe(0)
  })
})
